from decimal import Decimal

from django.conf import settings
from django.db import transaction
from django.db.models import Sum
from django.http import FileResponse
from django.shortcuts import get_object_or_404, render
from django.urls import reverse
from rest_framework import generics, permissions
from rest_framework.response import Response
from rest_framework.views import APIView
from drf_spectacular.utils import OpenApiTypes, extend_schema

from factory.models import ManufacturingRecord
from lab.models import LabTest
from users.file_views import _file_response
from users.permissions import IsApprovedBusinessUser, IsVerifiedActiveUser
from users.services import log_activity

from .models import Product, ProductBatch
from .serializers import ProductCreateSerializer, ProductSerializer


def build_product_verification_url(product, request=None):
    relative_url = reverse('product-verify-html', kwargs={'qr_reference': product.qr_reference})
    if request is not None:
        return request.build_absolute_uri(relative_url)
    base_url = settings.PRODUCT_VERIFICATION_BASE_URL.rstrip('/')
    return f'{base_url}{relative_url}'


class ProductCreateView(APIView):
    permission_classes = (IsApprovedBusinessUser,)

    @extend_schema(request=ProductCreateSerializer, responses={201: ProductSerializer})
    @transaction.atomic
    def post(self, request):
        if request.user.role != 'FACTORY':
            return Response({'detail': 'Only factory users can create products.'}, status=403)
        serializer = ProductCreateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        profile = getattr(request.user, 'factory_profile', None)
        if not profile:
            return Response({'detail': 'Factory profile is not configured.'}, status=404)
        record = ManufacturingRecord.objects.select_for_update().filter(
            manufacturing_id=data['manufacturing_id'],
            factory=profile,
            status=ManufacturingRecord.Status.COMPLETED,
        ).first()
        if not record:
            return Response({'detail': 'Completed manufacturing record not found.'}, status=404)
        links = list(record.input_batches.select_related('herb_batch').all())
        if not links:
            return Response({'detail': 'Manufacturing record has no input batches.'}, status=400)
        if data['unit'] != record.unit:
            return Response({'detail': 'Product unit must match the manufacturing output unit.'}, status=400)
        allocated_quantity = record.products.aggregate(total=Sum('total_quantity'))['total'] or Decimal('0')
        if allocated_quantity + data['total_quantity'] > record.output_quantity:
            return Response(
                {'detail': 'Product quantity allocations cannot exceed the manufacturing output.'},
                status=400,
            )
        product = Product.objects.create(
            product_name=data['product_name'],
            description=data.get('description', ''),
            product_type=data['product_type'],
            manufacturer=profile,
            manufacturing_record=record,
            manufacture_date=data['manufacture_date'],
            expiry_date=data.get('expiry_date'),
            batch_number=data['batch_number'],
            total_quantity=data['total_quantity'],
            unit=data['unit'],
            product_image=data.get('product_image'),
        )
        for link in links:
            ProductBatch.objects.create(
                product=product,
                herb_batch=link.herb_batch,
                quantity_used=link.quantity_used,
                unit=link.unit,
            )
        product.verification_url = build_product_verification_url(product, request)
        product.save(update_fields=['verification_url', 'updated_at'])
        log_activity(
            request.user,
            'PRODUCT_CREATED',
            'Product',
            product.product_id,
            f'Created product {product.product_name}',
        )
        return Response(ProductSerializer(product, context={'request': request}).data, status=201)


class ProductListView(generics.ListAPIView):
    serializer_class = ProductSerializer
    permission_classes = (IsVerifiedActiveUser,)

    def get_queryset(self):
        if getattr(self.request.user, 'is_staff', False):
            return Product.objects.all()
        profile = getattr(self.request.user, 'factory_profile', None)
        return Product.objects.filter(manufacturer=profile) if profile else Product.objects.none()


class ProductDetailView(generics.RetrieveAPIView):
    serializer_class = ProductSerializer
    permission_classes = (IsVerifiedActiveUser,)
    lookup_field = 'product_id'

    def get_queryset(self):
        if getattr(self.request.user, 'is_staff', False):
            return Product.objects.all()
        profile = getattr(self.request.user, 'factory_profile', None)
        return Product.objects.filter(manufacturer=profile) if profile else Product.objects.none()


class ProductQRView(APIView):
    permission_classes = (IsApprovedBusinessUser,)

    @extend_schema(request=None, responses={200: ProductSerializer})
    def post(self, request, product_id):
        product = Product.objects.filter(product_id=product_id).first()
        if not product:
            return Response({'detail': 'Product not found.'}, status=404)
        if not getattr(request.user, 'is_staff', False):
            profile = getattr(request.user, 'factory_profile', None)
            if not profile or product.manufacturer_id != profile.id:
                return Response({'detail': 'Access denied.'}, status=403)
        product.verification_url = build_product_verification_url(product, request)
        product.save(update_fields=['verification_url', 'updated_at'])
        return Response(ProductSerializer(product, context={'request': request}).data)


class PublicProductAssetView(APIView):
    permission_classes = (permissions.AllowAny,)
    authentication_classes = ()

    @extend_schema(responses={200: OpenApiTypes.BINARY, 404: OpenApiTypes.OBJECT})
    def get(self, request, product_id, asset):
        product = get_object_or_404(
            Product,
            product_id=product_id,
            status__in=(Product.Status.ACTIVE, Product.Status.COMPLETED),
        )
        field_file = {
            'image': product.product_image,
            'qr': product.qr_code_image,
        }.get(asset)
        if not field_file:
            return Response({'detail': 'Product asset not found.'}, status=404)
        extension = field_file.name.rsplit('.', 1)[-1].lower()
        content_type = {
            'jpg': 'image/jpeg',
            'jpeg': 'image/jpeg',
            'png': 'image/png',
            'webp': 'image/webp',
        }.get(extension, 'application/octet-stream')
        response = FileResponse(field_file.open('rb'), content_type=content_type)
        response['X-Content-Type-Options'] = 'nosniff'
        return response


class PublicProductVerificationView(APIView):
    permission_classes = (permissions.AllowAny,)
    authentication_classes = ()

    @extend_schema(responses={200: OpenApiTypes.OBJECT, 404: OpenApiTypes.OBJECT})
    def get(self, request, qr_reference):
        product = (
            Product.objects
            .select_related('manufacturer', 'manufacturing_record')
            .prefetch_related(
                'input_batches__herb_batch__farmer',
                'input_batches__herb_batch__field_evidence',
                'input_batches__herb_batch__laboratory_tests',
                'input_batches__herb_batch__laboratory_tests__laboratory',
                'input_batches__herb_batch__laboratory_tests__measurements',
                'input_batches__herb_batch__transfers__from_party',
                'input_batches__herb_batch__transfers__to_party',
            )
            .filter(qr_reference=qr_reference)
            .first()
        )
        if not product:
            return Response({'detail': 'UNAVAILABLE'}, status=404)

        input_batches = []
        verification_status = 'VERIFIED'
        for link in product.input_batches.all():
            batch = link.herb_batch
            tests = batch.laboratory_tests.all()
            latest_test = tests[0] if tests else None
            if batch.status == 'REJECTED' or (latest_test and latest_test.status == 'REJECTED'):
                verification_status = 'REJECTED'
            elif batch.status == 'ON_HOLD' or not latest_test or latest_test.status != 'APPROVED':
                if verification_status != 'REJECTED':
                    verification_status = 'INCOMPLETE'
            input_batches.append({
                'batch_id': batch.batch_id,
                'herb_name': batch.herb_name,
                'botanical_name': batch.botanical_name,
                'plant_part': batch.plant_part,
                'cultivar': batch.cultivar,
                'quality_grade': batch.quality_grade,
                'source_type': batch.source_type,
                'gacp_attested': batch.gacp_attested,
                'farmer_name': batch.farmer.farmer_name,
                'quantity_used': str(link.quantity_used),
                'unit': link.unit,
                'origin': {
                    'village': batch.village,
                    'district': batch.district,
                    'state': batch.state,
                    'collection_date': batch.collection_date,
                    'collection_time': batch.collection_time,
                },
                'field_evidence': [
                    {
                        'evidence_id': str(ev.evidence_id),
                        'kind': ev.kind,
                        'file_url': request.build_absolute_uri(ev.file.url) if ev.file else None,
                        'label': ev.label or ev.kind,
                        'created_at': ev.created_at,
                    }
                    for ev in batch.field_evidence.all()
                ],
                'laboratory_test_status': latest_test.status if latest_test else None,
                'certificate_available': bool(latest_test and latest_test.certificate_file),
                'certificate_url': (
                    request.build_absolute_uri(
                        reverse(
                            'product-public-certificate',
                            kwargs={'qr_reference': product.qr_reference, 'test_id': latest_test.test_id},
                        )
                    )
                    if latest_test
                    and latest_test.certificate_file
                    and latest_test.status in (LabTest.Status.APPROVED, LabTest.Status.REJECTED)
                    else None
                ),
                'laboratory_name': (
                    latest_test.laboratory.laboratory_name if latest_test else None
                ),
                'test_type': latest_test.test_type if latest_test else None,
                'test_date': latest_test.test_date if latest_test else None,
                'test_result': (
                    latest_test.test_result
                    if latest_test and latest_test.status in (LabTest.Status.APPROVED, LabTest.Status.REJECTED)
                    else None
                ),
                'result_summary': (
                    latest_test.result_summary
                    if latest_test and latest_test.status in (LabTest.Status.APPROVED, LabTest.Status.REJECTED)
                    else None
                ),
                'lab_measurements': (
                    [
                        {
                            'analyte': measurement.analyte,
                            'method': measurement.method,
                            'result_value': measurement.result_value,
                            'numeric_value': (
                                str(measurement.numeric_value)
                                if measurement.numeric_value is not None
                                else None
                            ),
                            'unit': measurement.unit,
                            'threshold': measurement.threshold,
                            'verdict': measurement.verdict,
                        }
                        for measurement in latest_test.measurements.all()
                    ]
                    if latest_test and latest_test.status in (LabTest.Status.APPROVED, LabTest.Status.REJECTED)
                    else []
                ),
                'lab_reports': [
                    {
                        'test_id': str(test.test_id),
                        'laboratory_name': test.laboratory.laboratory_name,
                        'test_type': test.test_type,
                        'test_date': test.test_date,
                        'status': test.status,
                        'test_result': test.test_result if test.status in (LabTest.Status.APPROVED, LabTest.Status.REJECTED) else '',
                        'result_summary': test.result_summary if test.status in (LabTest.Status.APPROVED, LabTest.Status.REJECTED) else '',
                        'remarks': test.remarks,
                        'certificate_available': bool(test.certificate_file),
                        'certificate_url': (
                            request.build_absolute_uri(
                                reverse(
                                    'product-public-certificate',
                                    kwargs={'qr_reference': product.qr_reference, 'test_id': test.test_id},
                                )
                            )
                            if test.certificate_file and test.status in (LabTest.Status.APPROVED, LabTest.Status.REJECTED)
                            else None
                        ),
                        'measurements': [
                            {
                                'analyte': m.analyte,
                                'method': m.method,
                                'result_value': m.result_value,
                                'numeric_value': str(m.numeric_value) if m.numeric_value is not None else None,
                                'unit': m.unit,
                                'threshold': m.threshold,
                                'verdict': m.verdict,
                            }
                            for m in test.measurements.all()
                        ] if test.status in (LabTest.Status.APPROVED, LabTest.Status.REJECTED) else [],
                    }
                    for test in tests
                ],
                'transfer_history': [
                    {
                        'event_id': str(event.event_id),
                        'status': event.status,
                        'from_name': event.from_party.name,
                        'from_role': event.from_party.role,
                        'to_name': event.to_party.name,
                        'to_role': event.to_party.role,
                        'quantity': str(event.quantity),
                        'transfer_date': event.transfer_date,
                        'transfer_location': event.transfer_location,
                        'remarks': event.remarks,
                    }
                    for event in batch.transfers.all()
                ],
            })

        if product.status in ('REJECTED', 'HOLD'):
            verification_status = 'REJECTED'
        elif (
            product.status not in ('ACTIVE', 'COMPLETED')
            or product.manufacturing_record.status != ManufacturingRecord.Status.COMPLETED
        ) and verification_status != 'REJECTED':
            verification_status = 'INCOMPLETE'
        if not input_batches:
            verification_status = 'INCOMPLETE'

        return Response({
            'verification_status': verification_status,
            'product': {
                'product_id': str(product.product_id),
                'product_name': product.product_name,
                'product_type': product.product_type,
                'description': product.description,
                'manufacture_date': product.manufacture_date,
                'expiry_date': product.expiry_date,
                'total_quantity': str(product.total_quantity),
                'unit': product.unit,
                'status': product.status,
                'manufacturer_name': product.manufacturer.factory_name,
                'manufacturer_registration': product.manufacturer.registration_number,
                'manufacturer_address': product.manufacturer.address,
                'batch_number': product.batch_number,
                'qr_reference': product.qr_reference,
                'product_image_url': (
                    request.build_absolute_uri(
                        reverse(
                            'product-asset',
                            kwargs={
                                'product_id': product.product_id,
                                'asset': 'image',
                            },
                        )
                    )
                    if product.product_image else None
                ),
                'qr_code_url': (
                    request.build_absolute_uri(
                        reverse(
                            'product-asset',
                            kwargs={
                                'product_id': product.product_id,
                                'asset': 'qr',
                            },
                        )
                    )
                    if product.qr_code_image else None
                ),
            },
            'manufacturing': {
                'manufacturing_id': product.manufacturing_record.manufacturing_id,
                'process_date': product.manufacturing_record.process_date,
                'process_description': product.manufacturing_record.process_description,
                'output_quantity': str(product.manufacturing_record.output_quantity),
                'unit': product.manufacturing_record.unit,
                'facility_line': product.manufacturing_record.facility_line,
                'standard_operating_procedure': product.manufacturing_record.standard_operating_procedure,
                'solvent_method': product.manufacturing_record.solvent_method,
            },
            'input_herb_batches': input_batches,
        })


# Bug #13: HTML page — rendered when consumer scans QR code
class PublicProductVerificationHTMLView(APIView):
    permission_classes = (permissions.AllowAny,)
    authentication_classes = ()

    def get(self, request, qr_reference):
        product = (
            Product.objects
            .select_related('manufacturer', 'manufacturing_record')
            .prefetch_related(
                'input_batches__herb_batch__farmer',
                'input_batches__herb_batch__field_evidence',
                'input_batches__herb_batch__laboratory_tests',
                'input_batches__herb_batch__laboratory_tests__laboratory',
                'input_batches__herb_batch__laboratory_tests__measurements',
                'input_batches__herb_batch__transfers__from_party',
                'input_batches__herb_batch__transfers__to_party',
            )
            .filter(qr_reference=qr_reference)
            .first()
        )
        if not product:
            return render(request, 'product/verify_not_found.html',
                          {'qr_reference': qr_reference}, status=404)

        input_batches = []
        verification_status = 'VERIFIED'
        for link in product.input_batches.all():
            batch = link.herb_batch
            tests = batch.laboratory_tests.all()
            latest_test = tests[0] if tests else None
            if batch.status == 'REJECTED' or (latest_test and latest_test.status == 'REJECTED'):
                verification_status = 'REJECTED'
            elif batch.status == 'ON_HOLD' or not latest_test or latest_test.status != 'APPROVED':
                if verification_status != 'REJECTED':
                    verification_status = 'INCOMPLETE'

            transfers = [
                {
                    'event_id': str(event.event_id),
                    'status': event.status,
                    'from_name': event.from_party.name,
                    'from_role': event.from_party.role,
                    'to_name': event.to_party.name,
                    'to_role': event.to_party.role,
                    'quantity': str(event.quantity),
                    'transfer_date': event.transfer_date,
                    'transfer_location': event.transfer_location,
                    'remarks': event.remarks,
                }
                for event in batch.transfers.all()
            ]
            evidence_list = [
                {
                    'evidence_id': str(ev.evidence_id),
                    'kind': ev.kind,
                    'file_url': request.build_absolute_uri(ev.file.url) if ev.file else None,
                    'label': ev.label or ev.kind,
                    'created_at': ev.created_at,
                }
                for ev in batch.field_evidence.all()
            ]
            lab_reports = [
                {
                    'test_id': str(test.test_id),
                    'lab_name': test.laboratory.laboratory_name,
                    'test_type': test.test_type,
                    'test_date': test.test_date,
                    'status': test.status,
                    'test_result': test.test_result if test.status in (LabTest.Status.APPROVED, LabTest.Status.REJECTED) else '',
                    'result_summary': test.result_summary if test.status in (LabTest.Status.APPROVED, LabTest.Status.REJECTED) else '',
                    'remarks': test.remarks,
                    'certificate_available': bool(test.certificate_file),
                    'certificate_url': (
                        request.build_absolute_uri(
                            reverse(
                                'product-public-certificate',
                                kwargs={'qr_reference': product.qr_reference, 'test_id': test.test_id},
                            )
                        )
                        if test.certificate_file and test.status in (LabTest.Status.APPROVED, LabTest.Status.REJECTED)
                        else None
                    ),
                    'measurements': [
                        {
                            'analyte': m.analyte,
                            'method': m.method,
                            'result_value': m.result_value,
                            'unit': m.unit,
                            'threshold': m.threshold,
                            'verdict': m.verdict,
                        }
                        for m in test.measurements.all()
                    ] if test.status in (LabTest.Status.APPROVED, LabTest.Status.REJECTED) else [],
                }
                for test in tests
            ]
            measurements = []
            if latest_test and latest_test.status in (LabTest.Status.APPROVED, LabTest.Status.REJECTED):
                measurements = [
                    {
                        'analyte': m.analyte,
                        'method': m.method,
                        'result_value': m.result_value,
                        'unit': m.unit,
                        'threshold': m.threshold,
                        'verdict': m.verdict,
                    }
                    for m in latest_test.measurements.all()
                ]
            input_batches.append({
                'batch_id': batch.batch_id,
                'herb_name': batch.herb_name,
                'botanical_name': batch.botanical_name,
                'plant_part': batch.plant_part,
                'cultivar': batch.cultivar,
                'quality_grade': batch.quality_grade,
                'source_type': batch.get_source_type_display(),
                'gacp_attested': batch.gacp_attested,
                'farmer_name': batch.farmer.farmer_name,
                'quantity_used': str(link.quantity_used),
                'unit': link.unit,
                'village': batch.village,
                'district': batch.district,
                'state': batch.state,
                'collection_date': batch.collection_date,
                'lab_status': latest_test.status if latest_test else None,
                'lab_name': latest_test.laboratory.laboratory_name if latest_test else None,
                'test_type': latest_test.test_type if latest_test else None,
                'test_date': latest_test.test_date if latest_test else None,
                'test_result': (
                    latest_test.test_result
                    if latest_test and latest_test.status in (LabTest.Status.APPROVED, LabTest.Status.REJECTED)
                    else None
                ),
                'result_summary': (
                    latest_test.result_summary
                    if latest_test and latest_test.status in (LabTest.Status.APPROVED, LabTest.Status.REJECTED)
                    else None
                ),
                'certificate_available': bool(latest_test and latest_test.certificate_file),
                'measurements': measurements,
                'lab_reports': lab_reports,
                'field_evidence': evidence_list,
                'transfers': transfers,
            })

        if product.status in ('REJECTED', 'HOLD'):
            verification_status = 'REJECTED'
        elif (
            product.status not in ('ACTIVE', 'COMPLETED')
            or product.manufacturing_record.status != ManufacturingRecord.Status.COMPLETED
        ) and verification_status != 'REJECTED':
            verification_status = 'INCOMPLETE'
        if not input_batches:
            verification_status = 'INCOMPLETE'

        product_image_url = None
        if product.product_image:
            product_image_url = request.build_absolute_uri(
                reverse('product-asset', kwargs={'product_id': product.product_id, 'asset': 'image'})
            )

        context = {
            'product': product,
            'product_image_url': product_image_url,
            'verification_status': verification_status,
            'input_batches': input_batches,
        }
        return render(request, 'product/verify.html', context)


class PublicProductLabCertificateView(APIView):
    permission_classes = (permissions.AllowAny,)
    authentication_classes = ()

    @extend_schema(responses={200: OpenApiTypes.BINARY, 404: OpenApiTypes.OBJECT})
    def get(self, request, qr_reference, test_id):
        product = get_object_or_404(Product, qr_reference=qr_reference)
        test = get_object_or_404(
            LabTest.objects.filter(
                batch__product_links__product=product,
                status__in=(LabTest.Status.APPROVED, LabTest.Status.REJECTED),
            ).distinct(),
            test_id=test_id,
        )
        return _file_response(test.certificate_file)
