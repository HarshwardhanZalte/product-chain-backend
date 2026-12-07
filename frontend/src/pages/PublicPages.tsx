import { ArrowLeft, ArrowRight, Camera, Leaf, Search, ShieldCheck, X } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { Html5Qrcode } from 'html5-qrcode'
import { Link, useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { productApi } from '../api/products'
import { getApiErrorMessage } from '../api/client'
import type { ProductVerification } from '../api/types'
import type { BatchHistoryEvent } from '../api/farmer'
import { TraceabilityGraph } from '../components/TraceabilityGraph'
import { Button, Card, EmptyState, ErrorState, LoadingState, StatusBadge } from '../components/UI'

function PublicShell({ children }: { children: ReactNode }) {
  return (
    <main className="public-page">
      <header className="public-header">
        <Link className="auth-brand" to="/">
          <span className="brand-mark"><Leaf size={19} /></span>
          <span><strong>Product Chain</strong><span>Botanical Traceability</span></span>
        </Link>
        <Link className="inline-link" to="/login">Participant sign in <ArrowRight size={13} /></Link>
      </header>
      {children}
    </main>
  )
}

function verificationReference(value: string): string {
  const scanned = value.trim()
  if (!scanned) return ''
  try {
    const url = new URL(scanned)
    const path = url.pathname.split('/').filter(Boolean)
    const verifyIndex = path.lastIndexOf('verify')
    if (verifyIndex >= 0 && path[verifyIndex + 1]) return decodeURIComponent(path[verifyIndex + 1])
    return decodeURIComponent(path[path.length - 1] ?? scanned)
  } catch {
    return scanned.replace(/^\/+|\/+$/g, '').split('/').pop() ?? scanned
  }
}

export function QrScannerPage() {
  const navigate = useNavigate()
  const scanner = useRef<Html5Qrcode | null>(null)
  const [manualCode, setManualCode] = useState('')
  const [running, setRunning] = useState(false)
  const [message, setMessage] = useState('')

  useEffect(() => () => {
    const activeScanner = scanner.current
    if (activeScanner?.isScanning) void activeScanner.stop().catch(() => undefined)
  }, [])

  const startScanner = async () => {
    setMessage('')
    try {
      const { Html5Qrcode: QrScanner } = await import('html5-qrcode')
      const instance = new QrScanner('product-chain-qr-reader')
      scanner.current = instance
      await instance.start(
        { facingMode: 'environment' },
        { fps: 10, qrbox: { width: 240, height: 240 } },
        (decoded) => {
          const reference = verificationReference(decoded)
          if (!reference) {
            setMessage('The QR code did not contain a product reference.')
            return
          }
          void instance.stop().then(() => setRunning(false)).catch((error: unknown) => setMessage(getApiErrorMessage(error)))
          navigate(`/verify/${encodeURIComponent(reference)}`)
        },
        () => undefined,
      )
      setRunning(true)
    } catch (error) {
      setMessage(getApiErrorMessage(error))
      scanner.current = null
    }
  }

  const stopScanner = async () => {
    if (!scanner.current?.isScanning) return
    try {
      await scanner.current.stop()
      setRunning(false)
      scanner.current = null
    } catch (error) {
      setMessage(getApiErrorMessage(error))
    }
  }

  return (
    <PublicShell>
      <section className="scanner-panel">
        <div className="eyebrow">Consumer verification</div>
        <h1>Scan a product QR code</h1>
        <p>Verify the product’s source batches, manufacturing record, and laboratory status from backend records.</p>
        <div className="scanner-frame">
          <div id="product-chain-qr-reader" />
          {!running && (
            <div className="scanner-placeholder">
              <span className="scanner-icon"><Camera size={24} /></span>
              <strong>Camera scan</strong>
              <span>Allow camera access to scan the product label.</span>
              <Button onClick={() => void startScanner()}><Camera size={14} /> Start camera</Button>
            </div>
          )}
        </div>
        {running && <Button onClick={() => void stopScanner()} variant="secondary"><X size={14} /> Stop camera</Button>}
        {message && <div style={{ marginTop: 14 }}><ErrorState message={message} /></div>}
        <div className="scanner-divider"><span>or enter a reference</span></div>
        <form className="toolbar scanner-manual" onSubmit={(event) => {
          event.preventDefault()
          const reference = verificationReference(manualCode)
          if (reference) navigate(`/verify/${encodeURIComponent(reference)}`)
        }}>
          <label className="search-control">
            <Search size={14} />
            <input aria-label="Product QR reference" onChange={(event) => setManualCode(event.target.value)} placeholder="Enter QR reference" value={manualCode} />
          </label>
          <Button disabled={!manualCode.trim()} type="submit">Verify <ArrowRight size={14} /></Button>
        </form>
        <Link className="inline-link" to="/"><ArrowLeft size={13} /> Back</Link>
      </section>
    </PublicShell>
  )
}

export function ProductVerificationPage({ reference }: { reference: string }) {
  const query = useQuery({
    queryKey: ['public-verification', reference],
    queryFn: () => productApi.verify(reference),
    enabled: Boolean(reference),
    retry: false,
  })

  return (
    <PublicShell>
      <section className="verification-page">
        <div className="verification-title">
          <div>
            <div className="eyebrow">Public product record</div>
            <h1>Product verification</h1>
            <p>Reference: <strong>{reference}</strong></p>
          </div>
          <Link className="button button-secondary" to="/scan"><Camera size={14} /> Scan another</Link>
        </div>
        {!reference && <EmptyState title="Missing product reference" message="Scan a QR code or enter its reference to view the record." />}
        {query.isLoading && <LoadingState label="Loading verified product records…" />}
        {query.error && <ErrorState message={getApiErrorMessage(query.error)} onRetry={() => void query.refetch()} />}
        {query.data && <VerificationRecord verification={query.data} />}
        <p className="verification-disclaimer">
          This page shows the current records supplied by the traceability service. It does not represent a blockchain or independent certification claim.
        </p>
      </section>
    </PublicShell>
  )
}

function VerificationRecord({ verification }: { verification: ProductVerification }) {
  const product = verification.product
  const manufacturing = verification.manufacturing
  return (
    <div className="verification-content">
      <div className="verification-hero">
        {product.product_image_url && <img alt={product.product_name} src={product.product_image_url} />}
        <div className="verification-product">
          <StatusBadge value={verification.verification_status} />
          <h2>{product.product_name}</h2>
          <p>{product.product_type} · Batch {product.batch_number}{product.total_quantity ? ` · ${product.total_quantity} ${product.unit ?? ''}` : ''}</p>
          <div className="verification-manufacturer"><ShieldCheck size={15} /> Manufactured by {product.manufacturer_name}{product.manufacturer_registration ? ` (${product.manufacturer_registration})` : ''}</div>
          <div className="verification-meta">
            <span>Manufactured {formatDate(product.manufacture_date)}</span>
            {product.expiry_date && <span>Expires {formatDate(product.expiry_date)}</span>}
            <span>Product status: {product.status.replaceAll('_', ' ')}</span>
          </div>
          {product.description && <p style={{ marginTop: 8, fontSize: 13 }}>{product.description}</p>}
        </div>
      </div>
      <Card title="Manufacturing record" subtitle={manufacturing.manufacturing_id ? `Run ${manufacturing.manufacturing_id}` : 'Current backend production data'}>
        <div className="card-body key-value-list">
          {product.manufacturer_address && <KeyValue label="Manufacturer address" value={product.manufacturer_address} />}
          <KeyValue label="Process date" value={formatDate(manufacturing.process_date)} />
          <KeyValue label="Process description" value={manufacturing.process_description} />
          {manufacturing.facility_line && <KeyValue label="Facility line" value={manufacturing.facility_line} />}
          {manufacturing.standard_operating_procedure && <KeyValue label="SOP reference" value={manufacturing.standard_operating_procedure} />}
          {manufacturing.solvent_method && <KeyValue label="Solvent / method" value={manufacturing.solvent_method} />}
          <KeyValue label="Recorded output" value={`${manufacturing.output_quantity} ${manufacturing.unit}`} />
        </div>
      </Card>
      <section className="lineage-section">
        <div className="eyebrow">Product lineage</div>
        <h2>Input batches, traceability graph, lab reports &amp; farmer evidence</h2>
        {verification.input_herb_batches.length === 0 ? (
          <EmptyState title="No source batches listed" message="The public verification response contains no input-batch records." />
        ) : verification.input_herb_batches.map((batch) => {
          const graphEvents: BatchHistoryEvent[] = [
            {
              event_type: 'BATCH_REGISTERED',
              event_id: batch.batch_id,
              status: 'VERIFIED',
              occurred_at: batch.origin.collection_date,
              herb_name: batch.herb_name,
              botanical_name: batch.botanical_name,
              farmer_name: batch.farmer_name,
              origin: [batch.origin.village, batch.origin.district, batch.origin.state].filter(Boolean).join(', '),
              collection_date: batch.origin.collection_date,
              quantity: batch.quantity_used,
              unit: batch.unit,
              gacp_attested: batch.gacp_attested,
            },
            ...batch.transfer_history.map((t) => ({
              event_type: 'TRANSFER',
              event_id: t.event_id,
              status: t.status,
              occurred_at: t.transfer_date,
              from: t.from_name,
              from_role: t.from_role,
              to: t.to_name,
              to_role: t.to_role,
              quantity: t.quantity,
              unit: batch.unit,
              transfer_date: t.transfer_date,
              transfer_location: t.transfer_location,
              remarks: t.remarks,
            })),
            ...(batch.lab_reports ?? []).map((r) => ({
              event_type: 'LAB_TEST',
              event_id: r.test_id,
              status: r.status,
              occurred_at: r.test_date,
              laboratory: r.laboratory_name,
              test_type: r.test_type,
              test_date: r.test_date,
              test_result: r.test_result,
              result_summary: r.result_summary,
              remarks: r.remarks,
              certificate_available: r.certificate_available,
              certificate_url: r.certificate_url,
              measurements: r.measurements,
            })),
            {
              event_type: 'PRODUCT',
              event_id: product.product_id,
              status: product.status,
              occurred_at: product.manufacture_date,
              product_name: product.product_name,
              product_type: product.product_type,
              batch_number: product.batch_number,
              manufacture_date: product.manufacture_date,
              total_quantity: product.total_quantity,
              unit: product.unit,
              qr_reference: product.qr_reference,
            },
          ]
          return (
            <Card className="lineage-card" key={batch.batch_id} title={`${batch.herb_name} · ${batch.batch_id}`} subtitle={`${batch.botanical_name}${batch.farmer_name ? ` · Farmer: ${batch.farmer_name}` : ''}`}>
              <div className="card-body">
                <div className="key-value-list">
                  <KeyValue label="Input amount" value={`${batch.quantity_used} ${batch.unit}`} />
                  <KeyValue label="Harvest origin" value={[batch.origin.village, batch.origin.district, batch.origin.state].filter(Boolean).join(', ') || 'Not recorded'} />
                  <KeyValue label="Harvest date" value={formatDate(batch.origin.collection_date)} />
                  {batch.plant_part && <KeyValue label="Plant part" value={batch.plant_part} />}
                  {batch.quality_grade && <KeyValue label="Quality grade" value={batch.quality_grade} />}
                  <KeyValue label="Latest laboratory status" value={batch.laboratory_test_status ?? 'No approved test recorded'} />
                  <KeyValue label="Laboratory" value={batch.laboratory_name ?? 'Not available'} />
                  {batch.test_type && <KeyValue label="Test type" value={batch.test_type} />}
                  {batch.test_date && <KeyValue label="Test date" value={formatDate(batch.test_date)} />}
                  {batch.result_summary && <KeyValue label="Result summary" value={batch.result_summary} />}
                  {batch.test_result && <KeyValue label="Observed lab result" value={batch.test_result} />}
                  <div className="key-value-row">
                    <span>Certificate</span>
                    <strong>
                      {batch.certificate_url ? (
                        <a className="inline-link" href={batch.certificate_url} rel="noreferrer" target="_blank">
                          Download certificate <ArrowRight size={12} />
                        </a>
                      ) : batch.certificate_available ? 'Available to authorized users' : 'Not available'}
                    </strong>
                  </div>
                </div>

                <div style={{ marginTop: 18 }}>
                  <strong style={{ fontSize: 12, color: 'var(--forest)', display: 'block', marginBottom: 6 }}>
                    Interactive traceability graph (click any stage for details &amp; lab reports)
                  </strong>
                  <TraceabilityGraph
                    batch={{
                      id: 0,
                      batch_id: batch.batch_id,
                      herb_name: batch.herb_name,
                      botanical_name: batch.botanical_name,
                      plant_part: batch.plant_part ?? '',
                      cultivar: batch.cultivar ?? '',
                      quality_grade: batch.quality_grade ?? '',
                      description: '',
                      packaging_details: '',
                      drying_notes: '',
                      gacp_attested: Boolean(batch.gacp_attested),
                      quantity: batch.quantity_used,
                      available_quantity: batch.quantity_used,
                      unit: batch.unit,
                      source_type: 'CULTIVATED',
                      collection_date: batch.origin.collection_date,
                      collection_time: batch.origin.collection_time ?? '',
                      latitude: null,
                      longitude: null,
                      collection_address: '',
                      village: batch.origin.village,
                      district: batch.origin.district,
                      state: batch.origin.state,
                      status: batch.laboratory_test_status ?? 'VERIFIED',
                      remarks: '',
                      created_at: batch.origin.collection_date,
                      farmer: 0,
                      current_owner: 0,
                    }}
                    history={graphEvents}
                  />
                </div>

                {(batch.field_evidence?.length ?? 0) > 0 && (
                  <div style={{ marginTop: 18 }}>
                    <strong style={{ fontSize: 12, color: 'var(--forest)', display: 'block', marginBottom: 8 }}>
                      Farmer field evidence ({batch.field_evidence!.length})
                    </strong>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: 10 }}>
                      {batch.field_evidence!.map((ev) => (
                        <a
                          href={ev.file_url ?? '#'}
                          key={ev.evidence_id}
                          rel="noreferrer"
                          style={{ border: '1px solid var(--line)', borderRadius: 10, padding: 8, textDecoration: 'none', color: 'var(--forest)', display: 'grid', gap: 6, background: '#fafbfa' }}
                          target="_blank"
                        >
                          {ev.kind === 'PHOTO' && ev.file_url ? (
                            <img alt={ev.label} src={ev.file_url} style={{ width: '100%', height: 100, objectFit: 'cover', borderRadius: 6 }} />
                          ) : (
                            <div style={{ height: 100, display: 'grid', placeItems: 'center', background: '#e7f4ec', borderRadius: 6, fontWeight: 700, fontSize: 12 }}>Document</div>
                          )}
                          <span style={{ fontSize: 11.5, fontWeight: 600 }}>{ev.label}</span>
                        </a>
                      ))}
                    </div>
                  </div>
                )}

                {batch.lab_measurements.length > 0 && (
                  <div className="table-wrap" style={{ marginTop: 16 }}>
                    <table className="data-table">
                      <thead><tr><th>Analyte</th><th>Method</th><th>Result</th><th>Threshold</th><th>Verdict</th></tr></thead>
                      <tbody>{batch.lab_measurements.map((measurement, index) => (
                        <tr key={`${measurement.analyte}-${index}`}>
                          <td>{measurement.analyte}</td><td>{measurement.method}</td>
                          <td>{measurement.result_value} {measurement.unit}</td><td>{measurement.threshold || '—'}</td>
                          <td><StatusBadge value={measurement.verdict} /></td>
                        </tr>
                      ))}</tbody>
                    </table>
                  </div>
                )}
                <div className="lineage-transfers">
                  <strong>Custody transfers</strong>
                  {batch.transfer_history.length === 0 ? <p>No transfer events in the public record.</p> : batch.transfer_history.map((transfer) => (
                    <div className="transfer-history-item" key={transfer.event_id}>
                      <span><StatusBadge value={transfer.status} /></span>
                      {transfer.from_name && transfer.to_name && <strong>{transfer.from_name} → {transfer.to_name}</strong>}
                      <span>{formatDate(transfer.transfer_date)}</span>
                      <span>{transfer.transfer_location || 'Location not recorded'}</span>
                    </div>
                  ))}
                </div>
              </div>
            </Card>
          )
        })}
      </section>
    </div>
  )
}

function KeyValue({ label, value }: { label: string; value: string }) {
  return <div className="key-value-row"><span>{label}</span><strong>{value || '—'}</strong></div>
}

function formatDate(value: string) {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(date)
}
