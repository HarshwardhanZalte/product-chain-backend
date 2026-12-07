import json
import logging
import os
import secrets
import smtplib
import urllib.error
import urllib.request
from hmac import compare_digest

from django.conf import settings
from django.core.mail import send_mail
from django.db import transaction
from django.utils import timezone

from .models import EmailOTP


DEFAULT_OTP = '666666'
logger = logging.getLogger(__name__)


class EmailDeliveryError(Exception):
    pass


def log_activity(user, action, entity_type, entity_id, description='', ip_address=None):
    from .models import ActivityLog

    ActivityLog.objects.create(
        user=user if getattr(user, 'is_authenticated', False) else None,
        action=action,
        entity_type=entity_type,
        entity_id=str(entity_id),
        description=description,
        ip_address=ip_address,
    )


@transaction.atomic
def update_profile_for_review(serializer, user):
    from .models import ProfileEditRequest

    profile = serializer.instance
    changed_fields = {
        field_name: value
        for field_name, value in serializer.validated_data.items()
        if getattr(profile, field_name) != value
    }
    if not changed_fields:
        return profile

    if profile.verification_status == 'VERIFIED':
        # Keep the verified profile active so the user is NOT blocked from performing actions.
        # Queue the proposed changes as a PROFILE_EDIT request for admin approval.
        previous_data = {
            field_name: (
                str(getattr(profile, field_name))
                if getattr(profile, field_name) is not None
                else ''
            )
            for field_name in changed_fields
        }
        proposed_data = {
            field_name: (str(value) if value is not None else '')
            for field_name, value in changed_fields.items()
        }
        ProfileEditRequest.objects.filter(
            user=user,
            status=ProfileEditRequest.Status.PENDING,
        ).update(
            status=ProfileEditRequest.Status.REJECTED,
            review_note='Superseded by a newer profile edit request.',
        )
        edit_request = ProfileEditRequest.objects.create(
            user=user,
            profile_type=profile.__class__.__name__,
            profile_id=str(profile.pk),
            previous_data=previous_data,
            proposed_data=proposed_data,
        )
        log_activity(
            user,
            'PROFILE_EDIT',
            'ProfileEditRequest',
            edit_request.request_id,
            f'PROFILE_EDIT requested by {user.email} ({", ".join(changed_fields.keys())}).',
        )
        return profile

    if profile.verification_status == 'REJECTED':
        profile = serializer.save(verification_status='PENDING')
        log_activity(
            user,
            'PROFILE_EDIT',
            profile.__class__.__name__,
            profile.pk,
            'Rejected profile updated; administrator review is required.',
        )
        return profile

    return serializer.save()


@transaction.atomic
def create_otp(user, purpose):
    now = timezone.now()
    active = (
        EmailOTP.objects
        .filter(user=user, purpose=purpose, used_at__isnull=True)
        .order_by('-created_at')
        .first()
    )
    if active and active.resend_available_at > now:
        return active, False

    if active:
        active.used_at = now
        active.save(update_fields=['used_at'])

    otp = f'{secrets.randbelow(1000000):06d}'
    expires_at = now + timezone.timedelta(minutes=settings.OTP_EXPIRY_MINUTES)
    resend_at = now + timezone.timedelta(
        seconds=settings.OTP_RESEND_COOLDOWN_SECONDS
    )
    record = EmailOTP.objects.create(
        user=user,
        purpose=purpose,
        otp_hash=EmailOTP.hash_otp(otp),
        expires_at=expires_at,
        resend_available_at=resend_at,
    )
    subject = 'Your verification code'
    body = f'Your OTP is {otp}. It expires in {settings.OTP_EXPIRY_MINUTES} minutes.'
    resend_api_key = os.getenv('RESEND_API_KEY', '').strip()

    try:
        if resend_api_key:
            payload = json.dumps({
                'from': settings.DEFAULT_FROM_EMAIL,
                'to': [user.email],
                'subject': subject,
                'text': body,
            }).encode('utf-8')
            req = urllib.request.Request(
                'https://api.resend.com/emails',
                data=payload,
                headers={
                    'Authorization': f'Bearer {resend_api_key}',
                    'Content-Type': 'application/json',
                    'User-Agent': 'ProductChain-Backend/1.0',
                },
                method='POST',
            )
            try:
                with urllib.request.urlopen(req, timeout=getattr(settings, 'EMAIL_TIMEOUT', 8)) as resp:
                    if resp.status >= 400:
                        raise EmailDeliveryError('Resend API rejected the OTP email.')
            except urllib.error.HTTPError as http_exc:
                err_body = http_exc.read().decode('utf-8', errors='replace')
                logger.error('Resend API error %s for %s: %s', http_exc.code, user.email, err_body)
                raise EmailDeliveryError('Unable to deliver the OTP email.') from http_exc
        else:
            sent_count = send_mail(
                subject,
                body,
                settings.DEFAULT_FROM_EMAIL,
                [user.email],
                fail_silently=False,
            )
            if sent_count != 1:
                raise EmailDeliveryError('The OTP email backend did not confirm delivery.')
    except EmailDeliveryError:
        raise
    except Exception as exc:
        logger.exception('Email delivery failed for user %s', user.email)
        raise EmailDeliveryError('Unable to deliver the OTP email.') from exc
    return record, True


@transaction.atomic
def verify_otp(user, purpose, otp):
    record = (
        EmailOTP.objects
        .filter(user=user, purpose=purpose, used_at__isnull=True)
        .select_for_update()
        .order_by('-created_at')
        .first()
    )
    if settings.DEBUG and compare_digest(otp, DEFAULT_OTP):
        if record:
            record.used_at = timezone.now()
            record.save(update_fields=['used_at'])
        return True, 'OTP verified.'

    if not record:
        return False, 'No active OTP found.'
    if record.expires_at <= timezone.now():
        return False, 'OTP has expired.'
    if record.attempts >= settings.OTP_MAX_ATTEMPTS:
        return False, 'OTP verification attempts exceeded.'

    record.attempts += 1
    record.save(update_fields=['attempts'])
    if not compare_digest(record.otp_hash, EmailOTP.hash_otp(otp)):
        return False, 'Invalid OTP.'

    record.used_at = timezone.now()
    record.save(update_fields=['used_at'])
    return True, 'OTP verified.'
