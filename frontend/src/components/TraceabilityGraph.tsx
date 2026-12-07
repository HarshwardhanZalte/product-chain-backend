import { ArrowRight, Beaker, CheckCircle2, Clock3, Download, Factory, Package, Sprout, Truck, XCircle } from 'lucide-react'
import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { farmerApi, type BatchHistoryEvent } from '../api/farmer'
import { getApiErrorMessage } from '../api/client'
import { labApi } from '../api/lab'
import { downloadBlob } from '../api/products'
import type { HerbBatch } from '../api/types'
import { useToast } from './ToastProvider'
import { Button, EmptyState, ErrorState, LoadingState, Modal, StatusBadge } from './UI'

function stageMeta(type: string) {
  switch (type) {
    case 'BATCH_REGISTERED':
      return { label: 'Harvest Registered', icon: Sprout, color: '#2e6a56', bg: '#e8f1eb' }
    case 'TRANSFER':
      return { label: 'Custody Transfer', icon: Truck, color: '#1d4ed8', bg: '#eff6ff' }
    case 'LAB_TEST':
      return { label: 'Laboratory Test', icon: Beaker, color: '#7c3aed', bg: '#f5f3ff' }
    case 'MANUFACTURING':
      return { label: 'Manufacturing Run', icon: Factory, color: '#b45309', bg: '#fffbeb' }
    case 'PRODUCT':
      return { label: 'Finished Product', icon: Package, color: '#0f766e', bg: '#f0fdfa' }
    default:
      return { label: type.replaceAll('_', ' '), icon: Clock3, color: '#475569', bg: '#f1f5f9' }
  }
}

function statusBorderColor(status: string) {
  const upper = status.toUpperCase()
  if (['APPROVED', 'ACCEPTED', 'COMPLETED', 'ACTIVE', 'VERIFIED'].includes(upper)) return '#2e6a56'
  if (['REJECTED', 'CANCELLED', 'FAILED'].includes(upper)) return '#b91c1c'
  return '#d97706'
}

export function TraceabilityGraph({
  batch,
  history,
}: {
  batch: HerbBatch
  history: BatchHistoryEvent[]
}) {
  const { notify } = useToast()
  const [selectedEvent, setSelectedEvent] = useState<BatchHistoryEvent | null>(null)
  const [downloadingId, setDownloadingId] = useState<string | null>(null)
  const labTests = history.filter((e) => e.event_type === 'LAB_TEST')

  const handleDownloadCertificate = async (test: BatchHistoryEvent) => {
    if (test.certificate_url) {
      window.open(test.certificate_url, '_blank', 'noopener,noreferrer')
      return
    }
    setDownloadingId(test.event_id)
    try {
      const blob = await labApi.downloadCertificate(test.event_id)
      downloadBlob(blob, `lab-certificate-${test.event_id}.pdf`)
    } catch (error) {
      notify(getApiErrorMessage(error), 'error')
    } finally {
      setDownloadingId(null)
    }
  }

  if (!history.length) {
    return <EmptyState title="No traceability events" message="Workflow events will appear here as the batch moves through the supply chain." />
  }

  return (
    <div>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, padding: '8px 2px' }}>
        {history.map((event, idx) => {
          const meta = stageMeta(event.event_type)
          const Icon = meta.icon
          const border = statusBorderColor(event.status || '')
          return (
            <div key={`${event.event_type}-${event.event_id}-${idx}`} style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <button
                onClick={() => setSelectedEvent(event)}
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'flex-start',
                  gap: 6,
                  minWidth: 168,
                  maxWidth: 210,
                  padding: '12px 14px',
                  borderRadius: 12,
                  border: `2px solid ${border}`,
                  background: '#ffffff',
                  cursor: 'pointer',
                  textAlign: 'left',
                  boxShadow: '0 2px 8px rgba(0,0,0,0.04)',
                  transition: 'transform 0.15s ease',
                }}
                title="Click to inspect full stage details and lab reports"
                type="button"
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%', gap: 6 }}>
                  <span style={{ display: 'inline-grid', placeItems: 'center', width: 28, height: 28, borderRadius: 8, background: meta.bg, color: meta.color }}>
                    <Icon size={15} />
                  </span>
                  <StatusBadge value={event.status} />
                </div>
                <strong style={{ fontSize: 12.5, color: 'var(--forest)', lineHeight: 1.25 }}>{meta.label}</strong>
                <span style={{ fontSize: 11, color: 'var(--muted)', lineHeight: 1.3 }}>
                  {event.event_type === 'TRANSFER' && event.from && event.to
                    ? `${event.from} → ${event.to}`
                    : event.event_type === 'LAB_TEST'
                      ? event.laboratory || 'Laboratory'
                      : event.event_type === 'MANUFACTURING'
                        ? event.product_name || 'Production run'
                        : event.event_type === 'PRODUCT'
                          ? event.product_name || 'Retail product'
                          : event.origin || batch.herb_name}
                </span>
                <span style={{ fontSize: 10, color: 'var(--muted)' }}>
                  {event.occurred_at ? new Date(event.occurred_at).toLocaleDateString() : ''} · Click for details
                </span>
              </button>
              {idx < history.length - 1 && (
                <ArrowRight size={18} style={{ color: 'var(--muted)', flexShrink: 0 }} />
              )}
            </div>
          )
        })}
      </div>

      {selectedEvent && (
        <Modal
          description={`${batch.herb_name} (${batch.botanical_name}) · Batch ${batch.batch_id}`}
          onClose={() => setSelectedEvent(null)}
          title={`${stageMeta(selectedEvent.event_type).label} Details`}
        >
          <div style={{ display: 'grid', gap: 16 }}>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
                <strong style={{ fontSize: 12, color: 'var(--forest)' }}>Stage information</strong>
                <StatusBadge value={selectedEvent.status} />
              </div>
              <div className="key-value-list">
                <div className="key-value-row"><span>Event ID</span><strong>{selectedEvent.event_id}</strong></div>
                <div className="key-value-row"><span>Recorded at</span><strong>{selectedEvent.occurred_at ? new Date(selectedEvent.occurred_at).toLocaleString() : '—'}</strong></div>

                {selectedEvent.event_type === 'BATCH_REGISTERED' && (
                  <>
                    <div className="key-value-row"><span>Farmer</span><strong>{selectedEvent.farmer_name || '—'}</strong></div>
                    <div className="key-value-row"><span>Harvest origin</span><strong>{selectedEvent.origin || [batch.village, batch.district, batch.state].filter(Boolean).join(', ')}</strong></div>
                    <div className="key-value-row"><span>Harvest date</span><strong>{selectedEvent.collection_date || batch.collection_date}</strong></div>
                    <div className="key-value-row"><span>Harvest quantity</span><strong>{selectedEvent.quantity || batch.quantity} {selectedEvent.unit || batch.unit}</strong></div>
                    <div className="key-value-row"><span>GACP attested</span><strong>{selectedEvent.gacp_attested ? 'Yes' : 'No'}</strong></div>
                  </>
                )}

                {selectedEvent.event_type === 'TRANSFER' && (
                  <>
                    <div className="key-value-row"><span>From</span><strong>{selectedEvent.from} {selectedEvent.from_role ? `(${selectedEvent.from_role})` : ''}</strong></div>
                    <div className="key-value-row"><span>To</span><strong>{selectedEvent.to} {selectedEvent.to_role ? `(${selectedEvent.to_role})` : ''}</strong></div>
                    <div className="key-value-row"><span>Quantity</span><strong>{selectedEvent.quantity} {selectedEvent.unit}</strong></div>
                    <div className="key-value-row"><span>Location</span><strong>{selectedEvent.transfer_location || '—'}</strong></div>
                    <div className="key-value-row"><span>Transfer date</span><strong>{selectedEvent.transfer_date || '—'}</strong></div>
                    <div className="key-value-row"><span>Remarks</span><strong>{selectedEvent.remarks || '—'}</strong></div>
                  </>
                )}

                {selectedEvent.event_type === 'LAB_TEST' && (
                  <>
                    <div className="key-value-row"><span>Laboratory</span><strong>{selectedEvent.laboratory || '—'}</strong></div>
                    <div className="key-value-row"><span>Test type</span><strong>{selectedEvent.test_type || '—'}</strong></div>
                    <div className="key-value-row"><span>Test date</span><strong>{selectedEvent.test_date || '—'}</strong></div>
                    <div className="key-value-row"><span>Result summary</span><strong>{selectedEvent.result_summary || '—'}</strong></div>
                    <div className="key-value-row"><span>Observed result</span><strong>{selectedEvent.test_result || '—'}</strong></div>
                    <div className="key-value-row"><span>Remarks</span><strong>{selectedEvent.remarks || '—'}</strong></div>
                    {selectedEvent.certificate_available && (
                      <div className="key-value-row">
                        <span>Certificate</span>
                        <Button
                          disabled={downloadingId === selectedEvent.event_id}
                          onClick={() => void handleDownloadCertificate(selectedEvent)}
                          variant="secondary"
                        >
                          <Download size={13} />
                          {downloadingId === selectedEvent.event_id ? 'Downloading…' : 'Download certificate'}
                        </Button>
                      </div>
                    )}
                  </>
                )}

                {selectedEvent.event_type === 'MANUFACTURING' && (
                  <>
                    <div className="key-value-row"><span>Factory</span><strong>{selectedEvent.factory_name || '—'}</strong></div>
                    <div className="key-value-row"><span>Formulation / Product</span><strong>{selectedEvent.product_name || '—'}</strong></div>
                    <div className="key-value-row"><span>Process date</span><strong>{selectedEvent.process_date || '—'}</strong></div>
                    <div className="key-value-row"><span>Quantity used</span><strong>{selectedEvent.quantity_used} {selectedEvent.unit}</strong></div>
                    <div className="key-value-row"><span>Output quantity</span><strong>{selectedEvent.output_quantity} {selectedEvent.unit}</strong></div>
                    <div className="key-value-row"><span>Facility line</span><strong>{selectedEvent.facility_line || '—'}</strong></div>
                    <div className="key-value-row"><span>Description</span><strong>{selectedEvent.process_description || '—'}</strong></div>
                  </>
                )}

                {selectedEvent.event_type === 'PRODUCT' && (
                  <>
                    <div className="key-value-row"><span>Product name</span><strong>{selectedEvent.product_name || '—'}</strong></div>
                    <div className="key-value-row"><span>Product type</span><strong>{selectedEvent.product_type || '—'}</strong></div>
                    <div className="key-value-row"><span>Retail batch #</span><strong>{selectedEvent.batch_number || '—'}</strong></div>
                    <div className="key-value-row"><span>Manufacture date</span><strong>{selectedEvent.manufacture_date || '—'}</strong></div>
                    <div className="key-value-row"><span>Total quantity</span><strong>{selectedEvent.total_quantity} {selectedEvent.unit}</strong></div>
                    <div className="key-value-row"><span>QR reference</span><strong>{selectedEvent.qr_reference || '—'}</strong></div>
                  </>
                )}
              </div>
            </div>

            {selectedEvent.event_type === 'LAB_TEST' && (selectedEvent.measurements?.length ?? 0) > 0 && (
              <div>
                <strong style={{ fontSize: 12, color: 'var(--forest)', display: 'block', marginBottom: 6 }}>Assay measurements</strong>
                <div className="table-wrap">
                  <table className="data-table">
                    <thead><tr><th>Analyte</th><th>Result</th><th>Threshold</th><th>Verdict</th></tr></thead>
                    <tbody>
                      {selectedEvent.measurements!.map((m, i) => (
                        <tr key={`${m.analyte}-${i}`}>
                          <td>{m.analyte}<span className="table-secondary">{m.method || '—'}</span></td>
                          <td>{m.result_value} {m.unit}</td>
                          <td>{m.threshold || '—'}</td>
                          <td><StatusBadge value={m.verdict} /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            <div className="divider" />

            <div>
              <strong style={{ fontSize: 12, color: 'var(--forest)', display: 'block', marginBottom: 6 }}>
                Batch summary &amp; lab reports ({labTests.length})
              </strong>
              <div className="key-value-list" style={{ marginBottom: 10 }}>
                <div className="key-value-row"><span>Batch ID</span><strong>{batch.batch_id}</strong></div>
                <div className="key-value-row"><span>Herb</span><strong>{batch.herb_name} ({batch.botanical_name})</strong></div>
                <div className="key-value-row"><span>Current status</span><strong>{batch.status.replaceAll('_', ' ')}</strong></div>
                <div className="key-value-row"><span>Available quantity</span><strong>{batch.available_quantity} {batch.unit}</strong></div>
              </div>
              {labTests.length === 0 ? (
                <span className="field-hint">No laboratory reports recorded for this batch yet.</span>
              ) : (
                <div style={{ display: 'grid', gap: 8 }}>
                  {labTests.map((test) => (
                    <div key={test.event_id} style={{ padding: 10, borderRadius: 10, border: '1px solid var(--line)', background: '#fafbfa' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                        <strong style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 6 }}>
                          {test.status === 'APPROVED' ? <CheckCircle2 size={14} color="#2e6a56" /> : test.status === 'REJECTED' ? <XCircle size={14} color="#b91c1c" /> : <Clock3 size={14} color="#d97706" />}
                          {test.laboratory || 'Laboratory'} · {test.test_type || 'Lab test'}
                        </strong>
                        <StatusBadge value={test.status} />
                      </div>
                      <div style={{ fontSize: 11.5, color: 'var(--muted)' }}>
                        {test.test_date ? `Date: ${test.test_date} · ` : ''}
                        {test.result_summary || test.test_result || 'Pending results'}
                      </div>
                      {test.certificate_available && (
                        <div style={{ marginTop: 8 }}>
                          <Button
                            disabled={downloadingId === test.event_id}
                            onClick={() => void handleDownloadCertificate(test)}
                            variant="secondary"
                          >
                            <Download size={13} />
                            {downloadingId === test.event_id ? 'Downloading…' : 'Download certificate'}
                          </Button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="form-actions">
              <Button onClick={() => setSelectedEvent(null)} variant="secondary">Close</Button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  )
}

export function BatchTraceabilityModal({
  batchId,
  onClose,
}: {
  batchId: string
  onClose: () => void
}) {
  const query = useQuery({
    queryKey: ['batch-history-graph', batchId],
    queryFn: () => farmerApi.history(batchId),
    enabled: Boolean(batchId),
  })

  return (
    <Modal
      description={`Interactive supply-chain journey for batch ${batchId}. Click any stage node for details and lab reports.`}
      onClose={onClose}
      title={`Traceability Graph · ${batchId}`}
    >
      {query.isLoading ? (
        <LoadingState label="Loading traceability graph…" />
      ) : query.error || !query.data ? (
        <ErrorState message={query.error ? getApiErrorMessage(query.error) : 'History unavailable.'} onRetry={() => void query.refetch()} />
      ) : (
        <TraceabilityGraph batch={query.data.batch} history={query.data.history} />
      )}
      <div className="form-actions" style={{ marginTop: 14 }}>
        <Button onClick={onClose} variant="secondary">Close</Button>
      </div>
    </Modal>
  )
}
