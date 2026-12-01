import { Search } from 'lucide-react'
import { useMemo, useState } from 'react'

export interface SearchableOption {
  value: string
  label: string
}

export function SearchableSelect({
  id,
  label,
  options,
  value,
  onChange,
  placeholder = 'Choose an option',
  searchPlaceholder = 'Type to filter list…',
  required = false,
  emptyMessage = 'No matching options found.',
  isLoading = false,
}: {
  id: string
  label: string
  options: SearchableOption[]
  value: string
  onChange: (value: string) => void
  placeholder?: string
  searchPlaceholder?: string
  required?: boolean
  emptyMessage?: string
  isLoading?: boolean
}) {
  const [filterText, setFilterText] = useState('')
  const filtered = useMemo(() => {
    const q = filterText.trim().toLowerCase()
    if (!q) return options
    return options.filter((opt) => opt.label.toLowerCase().includes(q) || opt.value.toLowerCase().includes(q))
  }, [filterText, options])

  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <label className="search-control" style={{ marginBottom: 6 }}>
        <Search size={13} />
        <input
          aria-label={`Search ${label}`}
          onChange={(e) => setFilterText(e.target.value)}
          placeholder={searchPlaceholder}
          type="text"
          value={filterText}
        />
      </label>
      <select id={id} onChange={(e) => onChange(e.target.value)} required={required} value={value}>
        <option value="">{isLoading ? 'Loading…' : placeholder}</option>
        {filtered.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </select>
      {!isLoading && filtered.length === 0 && <span className="field-hint">{emptyMessage}</span>}
    </div>
  )
}
