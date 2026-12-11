export const peso = (n: number) => `₱${Math.round(n).toLocaleString('en-PH')}`

export function verifiedLabel(days: number) {
  if (days <= 0) return 'Na-verify ngayon'
  if (days === 1) return 'Na-verify, 1 araw'
  if (days < 30) return `Na-verify, ${days} araw`
  const months = Math.round(days / 30)
  return `Na-verify, ${months} buwan`
}

export function compact(n: number) {
  if (Math.abs(n) < 1000) return String(n)
  const scales = [
    { value: 1000, suffix: 'K' },
    { value: 1_000_000, suffix: 'M' },
    { value: 1_000_000_000, suffix: 'B' },
    { value: 1_000_000_000_000, suffix: 'T' },
  ]
  let index = scales.length - 1
  while (index > 0 && Math.abs(n) < scales[index].value) index -= 1
  const render = (i: number) => `${(n / scales[i].value).toFixed(1).replace(/\.0$/, '')}${scales[i].suffix}`
  let text = render(index)
  if (Math.abs(Number.parseFloat(text)) >= 1000 && index < scales.length - 1) text = render(index + 1)
  return text
}

const MONTHS = ['Ene', 'Peb', 'Mar', 'Abr', 'May', 'Hun', 'Hul', 'Ago', 'Set', 'Okt', 'Nob', 'Dis']
export function shortDate(d: Date | string) {
  const date = typeof d === 'string' ? new Date(d) : d
  return `${MONTHS[date.getMonth()]} ${date.getDate()}, ${date.getFullYear()}`
}

export const img = (id: string, w = 800, h?: number) =>
  `https://images.unsplash.com/${id}?auto=format&fit=crop&w=${w}${h ? `&h=${h}` : ''}&q=70`
