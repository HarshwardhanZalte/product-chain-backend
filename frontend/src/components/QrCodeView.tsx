import QRCode from 'qrcode'
import { useEffect, useState } from 'react'

export async function generateQrDataUrl(url: string): Promise<string> {
  return QRCode.toDataURL(url, {
    width: 320,
    margin: 2,
    color: { dark: '#1b4332', light: '#ffffff' },
  })
}

export async function downloadQrPng(url: string, filename: string): Promise<void> {
  const dataUrl = await generateQrDataUrl(url)
  const link = document.createElement('a')
  link.href = dataUrl
  link.download = filename
  link.click()
}

export function QrCodeView({
  url,
  alt,
  className = 'qr-preview',
}: {
  url: string
  alt: string
  className?: string
}) {
  const [src, setSrc] = useState('')

  useEffect(() => {
    let active = true
    if (!url) return
    void generateQrDataUrl(url).then((dataUrl) => {
      if (active) setSrc(dataUrl)
    })
    return () => {
      active = false
    }
  }, [url])

  if (!src) return null
  return <img alt={alt} className={className} src={src} />
}
