import {
  ArrowLeft,
  ArrowRight,
  Beaker,
  Boxes,
  Check,
  ClipboardCheck,
  GitBranch,
  PackageCheck,
  Search,
  Truck,
  X,
} from 'lucide-react'
import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { collectorApi } from '../api/collector'
import { getApiErrorMessage } from '../api/client'
import { labApi } from '../api/lab'
import { participantsApi } from '../api/participants'
import type { HerbBatch, TransferEvent } from '../api/types'
import { SearchableSelect } from '../components/SearchableSelect'
import { BatchTraceabilityModal } from '../components/TraceabilityGraph'
import { Button, Card, EmptyState, ErrorState, LoadingState, Modal, PageHeader, StatCard, StatusBadge } from '../components/UI'
import { useToast } from '../components/ToastProvider'

function PageContent({ children }: { children: ReactNode }) {
  return <div className="page-content">{children}</div>
}

function TransferRows({
  events,
  onReview,
  onTrace,
}: {
  events: TransferEvent[]
  onReview?: (event: TransferEvent) => void
  onTrace?: (batchId: string) => void
}) {
  if (!events.length) return <EmptyState title="No transfers to show" message="Transfer activity will appear here when recorded by the backend." />
  return (
    <div className="table-wrap">
      <table className="data-table">
        <thead>
          <tr><th>Batch</th><th>From</th><th>To</th><th>Quantity</th><th>Location</th><th>Status</th>{(onReview || onTrace) && <th>Action</th>}</tr>
        </thead>
        <tbody>
          {events.map((event) => (
            <tr key={event.event_id}>
              <td><span className="table-primary">{event.herb_name}</span><span className="table-secondary">{event.batch_identifier}</span></td>
              <td>{event.from_party_name}</td>
              <td>{event.to_party_name}</td>
              <td>{formatQuantity(event.quantity)} {event.unit}</td>
              <td>{event.transfer_location || '—'}</td>
              <td><StatusBadge value={event.status} /></td>
              {(onReview || onTrace) && (
                <td>
                  <div className="toolbar">
                    {onTrace && (
                      <Button onClick={() => onTrace(event.batch_identifier)} variant="quiet">
                        <GitBranch size={12} /> Traceability
                      </Button>
                    )}
                    {onReview && <Button onClick={() => onReview(event)} variant="secondary">Review <ArrowRight size={12} /></Button>}
                  </div>
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export function CollectorDashboardPage() {
  const navigate = useNavigate()
  const dashboard = useQuery({ queryKey: ['collector', 'dashboard'], queryFn: collectorApi.dashboard })
  const incoming = useQuery({ queryKey: ['collector', 'incoming'], queryFn: collectorApi.pendingTransfers })
  const available = useQuery({ queryKey: ['collector', 'available'], queryFn: collectorApi.availableBatches })
  const history = useQuery({ queryKey: ['collector', 'history'], queryFn: collectorApi.history })
  const retry = () => {
    void dashboard.refetch()
    void incoming.refetch()
    void available.refetch()
    void history.refetch()
  }
  const error = dashboard.error ?? incoming.error ?? available.error ?? history.error
  if (dashboard.isLoading || incoming.isLoading || available.isLoading || history.isLoading) {
    return <PageContent><LoadingState /></PageContent>
  }
  if (error) return <PageContent><ErrorState message={getApiErrorMessage(error)} onRetry={retry} /></PageContent>

  const counts = dashboard.data
  const availableBatches = available.data?.results ?? []
  return (
    <PageContent>
      <PageHeader
        description="Review incoming custody requests and prepare approved batches for the next handover."
        eyebrow="Collector workspace"
        title="Collector dashboard"
        actions={<Link className="button button-primary" to="/collector/factory-transfers"><Truck size={15} /> Transfer to factory</Link>}
      />
      <div className="stat-grid">
        <StatCard icon={<Boxes size={16} />} label="Available batches" to="/collector/batches" value={availableBatches.length} />
        <StatCard icon={<ClipboardCheck size={16} />} label="Incoming requests" to="/collector/incoming" value={counts?.pending_transfers ?? 0} />
        <StatCard icon={<PackageCheck size={16} />} label="Accepted receipts" to="/collector/batches" value={counts?.accepted_transfers ?? 0} />
        <StatCard icon={<Truck size={16} />} label="Transfer events" to="/collector/factory-transfers" value={history.data?.count ?? 0} />
      </div>
      <div style={{ display: 'grid', gap: 17 }}>
        <Card
          title="Pending incoming transfers"
          subtitle="Accept or reject only after checking the batch and sender details."
          actions={<Link className="inline-link" to="/collector/incoming">View requests <ArrowRight size={12} /></Link>}
        >
          <TransferRows
            events={(incoming.data?.results ?? []).slice(0, 5)}
            onReview={(event) => navigate(`/collector/incoming/${event.event_id}`)}
          />
        </Card>
        <Card
          title="Available inventory"
          subtitle="Batches currently owned by your Collector account"
          actions={<Link className="inline-link" to="/collector/batches">View inventory</Link>}
        >
          {availableBatches.length === 0 ? (
            <EmptyState title="No available batches" message="Inventory appears after you accept an incoming transfer." />
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead><tr><th>Batch</th><th>Origin</th><th>Available quantity</th><th>Status</th></tr></thead>
                <tbody>
                  {availableBatches.slice(0, 5).map((batch) => (
                    <tr key={batch.batch_id}>
                      <td><span className="table-primary">{batch.herb_name}</span><span className="table-secondary">{batch.batch_id}</span></td>
                      <td>{[batch.village, batch.district].filter(Boolean).join(', ') || '—'}</td>
                      <td>{formatQuantity(batch.available_quantity)} {batch.unit}</td>
                      <td><StatusBadge value={batch.status} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>
    </PageContent>
  )
}

export function CollectorIncomingPage() {
  const navigate = useNavigate()
  const [search, setSearch] = useState('')
  const [sortBy, setSortBy] = useState<'date_desc' | 'date_asc' | 'herb_asc' | 'qty_desc'>('date_desc')
  const [traceBatchId, setTraceBatchId] = useState<string | null>(null)
  const query = useQuery({ queryKey: ['collector', 'incoming'], queryFn: collectorApi.pendingTransfers })
  const events = useMemo(() => {
    const raw = query.data?.results ?? []
    const q = search.trim().toLowerCase()
    const filtered = q
      ? raw.filter((e) => `${e.herb_name} ${e.batch_identifier} ${e.from_party_name} ${e.transfer_location}`.toLowerCase().includes(q))
      : [...raw]
    filtered.sort((a, b) => {
      if (sortBy === 'date_asc') return a.transfer_date.localeCompare(b.transfer_date)
      if (sortBy === 'herb_asc') return a.herb_name.localeCompare(b.herb_name)
      if (sortBy === 'qty_desc') return Number(b.quantity) - Number(a.quantity)
      return b.transfer_date.localeCompare(a.transfer_date)
    })
    return filtered
  }, [query.data?.results, search, sortBy])

  if (query.isLoading) return <PageContent><LoadingState /></PageContent>
  if (query.error) return <PageContent><ErrorState message={getApiErrorMessage(query.error)} onRetry={() => void query.refetch()} /></PageContent>
  return (
    <PageContent>
      <PageHeader eyebrow="Custody requests" title="Incoming transfers" description="Review sender, batch provenance, laboratory status, and dispatch notes before accepting." />
      <Card
        title="Pending transfer requests"
        subtitle={`${events.length} requests`}
        actions={
          <div className="toolbar">
            <label className="search-control">
              <Search size={14} />
              <input aria-label="Search incoming transfers" onChange={(e) => setSearch(e.target.value)} placeholder="Search batch, herb, sender…" value={search} />
            </label>
            <select aria-label="Sort incoming transfers" className="form-control" onChange={(e) => setSortBy(e.target.value as typeof sortBy)} style={{ width: 'auto' }} value={sortBy}>
              <option value="date_desc">Newest first</option>
              <option value="date_asc">Oldest first</option>
              <option value="herb_asc">Herb (A-Z)</option>
              <option value="qty_desc">Highest quantity</option>
            </select>
          </div>
        }
      >
        <TransferRows events={events} onReview={(event) => navigate(`/collector/incoming/${event.event_id}`)} onTrace={(id) => setTraceBatchId(id)} />
      </Card>
      {traceBatchId && <BatchTraceabilityModal batchId={traceBatchId} onClose={() => setTraceBatchId(null)} />}
    </PageContent>
  )
}

export function CollectorIncomingDetailPage() {
  const { eventId = '' } = useParams()
  const navigate = useNavigate()
  const { notify } = useToast()
  const queryClient = useQueryClient()
  const [remarks, setRemarks] = useState('')
  const [message, setMessage] = useState('')
  const pending = useQuery({ queryKey: ['collector', 'incoming'], queryFn: collectorApi.pendingTransfers })
  const event = pending.data?.results.find((item) => item.event_id === eventId)
  const action = useMutation({
    mutationFn: async (accepted: boolean) => {
      if (accepted) return collectorApi.accept(eventId, remarks)
      return collectorApi.reject(eventId, remarks)
    },
    onSuccess: async (_result, accepted) => {
      await queryClient.invalidateQueries({ queryKey: ['collector'] })
      notify(accepted ? 'Transfer accepted and custody updated.' : 'Transfer request rejected.')
      navigate('/collector/incoming', { replace: true })
    },
    onError: (error) => setMessage(getApiErrorMessage(error)),
  })

  if (pending.isLoading) return <PageContent><LoadingState /></PageContent>
  if (pending.error) return <PageContent><ErrorState message={getApiErrorMessage(pending.error)} onRetry={() => void pending.refetch()} /></PageContent>
  if (!event) return (
    <PageContent>
      <PageHeader eyebrow="Custody request" title="Transfer not found" actions={<Link className="button button-secondary" to="/collector/incoming"><ArrowLeft size={14} /> Incoming requests</Link>} />
      <EmptyState title="This request is no longer pending" message="It may have already been accepted, rejected, or removed from your pending list." />
    </PageContent>
  )

  return (
    <PageContent>
      <PageHeader
        eyebrow="Incoming transfer details"
        title={event.herb_name}
        description={`${event.batch_identifier} · ${formatQuantity(event.quantity)} ${event.unit}`}
        actions={<Link className="button button-secondary" to="/collector/incoming"><ArrowLeft size={14} /> Back to requests</Link>}
      />
      <div className="content-grid">
        <Card title="Batch and sender" subtitle="Review the transfer details before taking action">
          <div className="card-body key-value-list">
            <KeyValue label="Sender" value={event.from_party_name} />
            <KeyValue label="Batch identifier" value={event.batch_identifier} />
            <KeyValue label="Botanical name" value={event.botanical_name} />
            <KeyValue label="Quantity" value={`${formatQuantity(event.quantity)} ${event.unit}`} />
            <KeyValue label="Transfer location" value={event.transfer_location} />
            <KeyValue label="Transfer date" value={event.transfer_date} />
            <KeyValue label="Status" value={event.status.replaceAll('_', ' ')} />
            <KeyValue label="Transfer notes" value={event.remarks || 'No notes provided'} />
          </div>
        </Card>
        <Card title="Review decision" subtitle="A rejection reason is added to the transfer record.">
          <div className="card-body">
            <div className="field">
              <label htmlFor="transfer-review-notes">Review notes / rejection reason</label>
              <textarea id="transfer-review-notes" onChange={(input) => setRemarks(input.target.value)} placeholder="Add a note for the custody record…" value={remarks} />
            </div>
            {message && <div style={{ marginTop: 12 }}><ErrorState message={message} /></div>}
            <div className="form-actions" style={{ justifyContent: 'space-between' }}>
              <Button disabled={action.isPending} onClick={() => {
                if (!remarks.trim()) {
                  setMessage('Enter a rejection reason before rejecting.')
                  return
                }
                setMessage('')
                action.mutate(false)
              }} variant="danger"><X size={14} /> Reject</Button>
              <Button disabled={action.isPending} onClick={() => {
                setMessage('')
                action.mutate(true)
              }}>
                {action.isPending ? 'Saving…' : 'Accept transfer'} <Check size={14} />
              </Button>
            </div>
          </div>
        </Card>
      </div>
    </PageContent>
  )
}

function CollectorLabModal({
  batch,
  onClose,
}: {
  batch: HerbBatch
  onClose: () => void
}) {
  const { notify } = useToast()
  const queryClient = useQueryClient()
  const [laboratoryId, setLaboratoryId] = useState('')
  const [testType, setTestType] = useState('Purity and safety screening')
  const [message, setMessage] = useState('')
  const [working, setWorking] = useState(false)
  const labsQuery = useQuery({
    queryKey: ['participants', 'LAB'],
    queryFn: () => participantsApi.list('LAB'),
  })

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setMessage('')
    if (!laboratoryId) {
      setMessage('Select an approved laboratory.')
      return
    }
    if (testType.trim().length < 2) {
      setMessage('Enter the requested test type.')
      return
    }
    setWorking(true)
    try {
      await labApi.submitBatch({
        batch_id: batch.batch_id,
        laboratory_id: laboratoryId,
        test_type: testType.trim(),
        test_date: new Date().toISOString().slice(0, 10),
        test_parameters: {},
      })
      await queryClient.invalidateQueries({ queryKey: ['collector'] })
      notify('Laboratory test request submitted.')
      onClose()
    } catch (error) {
      setMessage(getApiErrorMessage(error))
    } finally {
      setWorking(false)
    }
  }

  return (
    <Modal
      description={`Choose a verified Lab for batch ${batch.batch_id}.`}
      onClose={onClose}
      title="Submit for laboratory testing"
    >
      {labsQuery.isLoading ? <LoadingState label="Loading approved laboratories…" /> : labsQuery.error ? (
        <ErrorState message={getApiErrorMessage(labsQuery.error)} onRetry={() => void labsQuery.refetch()} />
      ) : (
        <form className="auth-form" onSubmit={submit}>
          <SearchableSelect
            emptyMessage="No verified laboratories are available yet."
            id="collector-lab-select"
            label="Verified Laboratory"
            onChange={setLaboratoryId}
            options={(labsQuery.data?.results ?? []).map((lab) => ({
              value: lab.profile_id,
              label: `${lab.profile_name}${lab.profile_registration_number ? ` · ${lab.profile_registration_number}` : ''}`,
            }))}
            placeholder="Choose laboratory"
            required
            searchPlaceholder="Search verified laboratories…"
            value={laboratoryId}
          />
          <div className="field">
            <label htmlFor="collector-lab-test-type">Test type</label>
            <input id="collector-lab-test-type" onChange={(e) => setTestType(e.target.value)} placeholder="Purity and safety screening" required value={testType} />
          </div>
          {message && <ErrorState message={message} />}
          <div className="form-actions">
            <Button onClick={onClose} variant="secondary">Cancel</Button>
            <Button disabled={working || labsQuery.data?.results.length === 0} type="submit">
              {working ? 'Submitting…' : 'Submit test request'} <ArrowRight size={14} />
            </Button>
          </div>
        </form>
      )}
    </Modal>
  )
}

export function CollectorBatchesPage() {
  const [labBatch, setLabBatch] = useState<HerbBatch | null>(null)
  const [traceBatchId, setTraceBatchId] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [sortBy, setSortBy] = useState<'date_desc' | 'herb_asc' | 'qty_desc' | 'status_asc'>('date_desc')
  const query = useQuery({ queryKey: ['collector', 'available'], queryFn: collectorApi.availableBatches })

  const batches = useMemo(() => {
    const raw = query.data?.results ?? []
    const q = search.trim().toLowerCase()
    const filtered = q
      ? raw.filter((b) => `${b.herb_name} ${b.batch_id} ${b.botanical_name} ${b.village} ${b.district} ${b.status}`.toLowerCase().includes(q))
      : [...raw]
    filtered.sort((a, b) => {
      if (sortBy === 'herb_asc') return a.herb_name.localeCompare(b.herb_name)
      if (sortBy === 'qty_desc') return Number(b.available_quantity) - Number(a.available_quantity)
      if (sortBy === 'status_asc') return a.status.localeCompare(b.status)
      return b.created_at.localeCompare(a.created_at)
    })
    return filtered
  }, [query.data?.results, search, sortBy])

  if (query.isLoading) return <PageContent><LoadingState /></PageContent>
  if (query.error) return <PageContent><ErrorState message={getApiErrorMessage(query.error)} onRetry={() => void query.refetch()} /></PageContent>
  return (
    <PageContent>
      <PageHeader eyebrow="Owned inventory" title="Available batches" description="Only batches currently owned by your Collector account are listed." />
      <Card
        title="Available inventory"
        subtitle={`${batches.length} batches`}
        actions={
          <div className="toolbar">
            <label className="search-control">
              <Search size={14} />
              <input aria-label="Search batches" onChange={(e) => setSearch(e.target.value)} placeholder="Search batch, herb, origin…" value={search} />
            </label>
            <select aria-label="Sort batches" className="form-control" onChange={(e) => setSortBy(e.target.value as typeof sortBy)} style={{ width: 'auto' }} value={sortBy}>
              <option value="date_desc">Newest first</option>
              <option value="herb_asc">Herb (A-Z)</option>
              <option value="qty_desc">Highest quantity</option>
              <option value="status_asc">Status (A-Z)</option>
            </select>
          </div>
        }
      >
        {batches.length === 0 ? <EmptyState title="No inventory available" message="Accept an incoming transfer or adjust your search." /> : (
          <div className="table-wrap">
            <table className="data-table">
              <thead><tr><th>Batch</th><th>Botanical name</th><th>Origin</th><th>Available</th><th>Status</th><th>Action</th></tr></thead>
              <tbody>
                {batches.map((batch) => (
                  <tr key={batch.batch_id}>
                    <td><span className="table-primary">{batch.herb_name}</span><span className="table-secondary">{batch.batch_id}</span></td>
                    <td>{batch.botanical_name}</td>
                    <td>{[batch.village, batch.district, batch.state].filter(Boolean).join(', ')}</td>
                    <td>{formatQuantity(batch.available_quantity)} {batch.unit}</td>
                    <td><StatusBadge value={batch.status} /></td>
                    <td>
                      <div className="toolbar">
                        <Button onClick={() => setTraceBatchId(batch.batch_id)} variant="quiet">
                          <GitBranch size={12} /> Traceability
                        </Button>
                        {['WITH_COLLECTOR', 'APPROVED', 'REJECTED'].includes(batch.status) && (
                          <Button onClick={() => setLabBatch(batch)} variant="secondary">
                            <Beaker size={12} /> Request lab test
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {labBatch && <CollectorLabModal batch={labBatch} onClose={() => setLabBatch(null)} />}
      {traceBatchId && <BatchTraceabilityModal batchId={traceBatchId} onClose={() => setTraceBatchId(null)} />}
    </PageContent>
  )
}

export function CollectorFactoryTransferPage() {
  const { notify } = useToast()
  const queryClient = useQueryClient()
  const [activeTab, setActiveTab] = useState<'new' | 'history'>('new')
  const [batchId, setBatchId] = useState('')
  const [factoryId, setFactoryId] = useState('')
  const [location, setLocation] = useState('')
  const [remarks, setRemarks] = useState('')
  const [search, setSearch] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [historySearch, setHistorySearch] = useState('')
  const [historySort, setHistorySort] = useState<'date_desc' | 'date_asc' | 'herb_asc' | 'status_asc'>('date_desc')
  const [traceBatchId, setTraceBatchId] = useState<string | null>(null)
  const [message, setMessage] = useState('')

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search), 300)
    return () => window.clearTimeout(timer)
  }, [search])

  useEffect(() => {
    navigator.geolocation?.getCurrentPosition(
      (pos) => {
        const coords = `${pos.coords.latitude.toFixed(5)}, ${pos.coords.longitude.toFixed(5)}`
        setLocation((prev) => prev || coords)
      },
      () => {},
    )
  }, [])

  const batches = useQuery({ queryKey: ['collector', 'available'], queryFn: collectorApi.availableBatches })
  const factories = useQuery({
    queryKey: ['participants', 'FACTORY', debouncedSearch],
    queryFn: () => participantsApi.list('FACTORY', debouncedSearch),
  })
  const history = useQuery({ queryKey: ['collector', 'history'], queryFn: collectorApi.history })
  const selectedBatch = batches.data?.results.find((batch) => batch.batch_id === batchId)
  const mutation = useMutation({
    mutationFn: () => {
      if (!selectedBatch) throw new Error('Choose a batch from your current inventory.')
      if (!factoryId) throw new Error('Choose a verified Factory.')
      if (location.trim().length < 2) throw new Error('Enter a valid transfer location.')
      return collectorApi.initiate({
        batch_id: selectedBatch.batch_id,
        to_party: Number(factoryId),
        quantity: selectedBatch.available_quantity,
        transfer_location: location.trim(),
        remarks,
      })
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['collector'] })
      setBatchId('')
      setFactoryId('')
      setRemarks('')
      setMessage('')
      notify('Factory transfer initiated. The Factory must acknowledge receipt.')
      setActiveTab('history')
    },
    onError: (error) => setMessage(getApiErrorMessage(error)),
  })

  const historyEvents = useMemo(() => {
    const raw = history.data?.results ?? []
    const q = historySearch.trim().toLowerCase()
    const filtered = q
      ? raw.filter((e) => `${e.herb_name} ${e.batch_identifier} ${e.from_party_name} ${e.to_party_name} ${e.status}`.toLowerCase().includes(q))
      : [...raw]
    filtered.sort((a, b) => {
      if (historySort === 'date_asc') return a.transfer_date.localeCompare(b.transfer_date)
      if (historySort === 'herb_asc') return a.herb_name.localeCompare(b.herb_name)
      if (historySort === 'status_asc') return a.status.localeCompare(b.status)
      return b.transfer_date.localeCompare(a.transfer_date)
    })
    return filtered
  }, [history.data?.results, historySearch, historySort])

  if (batches.isLoading || history.isLoading) return <PageContent><LoadingState /></PageContent>
  const error = batches.error ?? factories.error ?? history.error
  if (error) return <PageContent><ErrorState message={getApiErrorMessage(error)} onRetry={() => {
    void batches.refetch()
    void factories.refetch()
    void history.refetch()
  }} /></PageContent>

  return (
    <PageContent>
      <PageHeader
        eyebrow="Factory dispatch"
        title="Transfer to factory"
        description="Select a batch and an approved Factory. The full available quantity moves after acceptance."
        actions={
          <div className="toolbar">
            <Button onClick={() => setActiveTab('new')} variant={activeTab === 'new' ? 'primary' : 'secondary'}>
              New transfer
            </Button>
            <Button onClick={() => setActiveTab('history')} variant={activeTab === 'history' ? 'primary' : 'secondary'}>
              Transfer history ({history.data?.count ?? 0})
            </Button>
          </div>
        }
      />
      {activeTab === 'new' ? (
        <Card title="Initiate a transfer" subtitle="Custody changes only after the recipient accepts the request.">
          <div className="card-body">
            <form className="auth-form" onSubmit={(event: FormEvent) => {
              event.preventDefault()
              setMessage('')
              mutation.mutate()
            }}>
              <SearchableSelect
                emptyMessage="No eligible inventory is available."
                id="collector-batch-select"
                label="Available batch"
                onChange={setBatchId}
                options={(batches.data?.results ?? []).map((batch) => ({
                  value: batch.batch_id,
                  label: `${batch.batch_id} · ${batch.herb_name} · ${formatQuantity(batch.available_quantity)} ${batch.unit} (${batch.status})`,
                }))}
                placeholder="Select an owned batch"
                required
                searchPlaceholder="Search owned batches by ID or herb…"
                value={batchId}
              />
              {selectedBatch && (
                <div className="alert">
                  <Boxes size={15} />Full batch: {formatQuantity(selectedBatch.available_quantity)} {selectedBatch.unit} · Status: {selectedBatch.status}
                </div>
              )}
              <div className="field">
                <label htmlFor="factory-directory-search">Search verified factories</label>
                <label className="search-control">
                  <Search size={14} />
                  <input id="factory-directory-search" onChange={(event) => setSearch(event.target.value)} placeholder="Factory or contact name" value={search} />
                </label>
              </div>
              <div className="field">
                <label htmlFor="factory-select">Factory recipient</label>
                <select id="factory-select" onChange={(event) => setFactoryId(event.target.value)} required value={factoryId}>
                  <option value="">{factories.isFetching ? 'Searching verified factories…' : 'Choose an approved Factory'}</option>
                  {(factories.data?.results ?? []).map((factory) => (
                    <option key={factory.user_id} value={factory.id}>
                      {factory.profile_name}{factory.profile_registration_number ? ` · ${factory.profile_registration_number}` : ''}
                    </option>
                  ))}
                </select>
                {!factories.isFetching && factories.data?.results.length === 0 && <span className="field-hint">No verified Factory accounts matched.</span>}
              </div>
              <div className="field">
                <label htmlFor="factory-transfer-location">Transfer location</label>
                <input id="factory-transfer-location" onChange={(event) => setLocation(event.target.value)} placeholder="City, district, or GPS coordinates" required value={location} />
              </div>
              <div className="field">
                <label htmlFor="factory-transfer-notes">Dispatch details</label>
                <textarea id="factory-transfer-notes" onChange={(event) => setRemarks(event.target.value)} value={remarks} />
              </div>
              {message && <ErrorState message={message} />}
              <Button className="button-full" disabled={mutation.isPending || !batches.data?.results.length || !factories.data?.results.length} type="submit">
                {mutation.isPending ? 'Initiating…' : 'Initiate factory transfer'} <ArrowRight size={14} />
              </Button>
            </form>
          </div>
        </Card>
      ) : (
        <Card
          title="Transfer status & history"
          subtitle={`${historyEvents.length} transfer events`}
          actions={
            <div className="toolbar">
              <label className="search-control">
                <Search size={14} />
                <input aria-label="Search transfer history" onChange={(e) => setHistorySearch(e.target.value)} placeholder="Search batch, herb, party…" value={historySearch} />
              </label>
              <select aria-label="Sort transfer history" className="form-control" onChange={(e) => setHistorySort(e.target.value as typeof historySort)} style={{ width: 'auto' }} value={historySort}>
                <option value="date_desc">Newest first</option>
                <option value="date_asc">Oldest first</option>
                <option value="herb_asc">Herb (A-Z)</option>
                <option value="status_asc">Status (A-Z)</option>
              </select>
            </div>
          }
        >
          <TransferRows events={historyEvents} onTrace={(id) => setTraceBatchId(id)} />
        </Card>
      )}
      {traceBatchId && <BatchTraceabilityModal batchId={traceBatchId} onClose={() => setTraceBatchId(null)} />}
    </PageContent>
  )
}

function KeyValue({ label, value }: { label: string; value: string }) {
  return <div className="key-value-row"><span>{label}</span><strong>{value || '—'}</strong></div>
}

function formatQuantity(value: string) {
  const number = Number(value)
  return Number.isFinite(number) ? new Intl.NumberFormat(undefined, { maximumFractionDigits: 3 }).format(number) : value
}
