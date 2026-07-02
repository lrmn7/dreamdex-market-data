const dangerous = /^[=+\-@\t\r]/

export function csvCell(value: unknown) {
  let text = String(value ?? '')
  if (dangerous.test(text)) text = `'${text}`
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
}

export function toCsv(headers: string[], rows: unknown[][]) {
  return [headers, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n') + '\r\n'
}
