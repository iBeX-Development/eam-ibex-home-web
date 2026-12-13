import { openWorkbook } from '../xlsx-import.js'
import { frequencyFields, hasCatalogColumns, label } from './bearing-data.mjs'

const MODEL_FIELDS = {
  Үйлдвэрлэгч: 'manufacturer',
  'Холхивчны бүтэн тэмдэглэгээ': 'designation',
  Ангилал: 'bearing_type',
  'SKF дэд ангилал': 'source_subtype',
  'Дотор диаметр, mm': 'bore_mm',
  'Гадна диаметр, mm': 'outer_diameter_mm',
  'Өргөн, mm': 'width_mm',
  'Limiting speed, r/min': 'limiting_speed_rpm',
  'Reference speed, r/min': 'reference_speed_rpm',
}
const rings = ['inner', 'outer']
const nativeColumns = ['speed_rpm', ...rings.flatMap(ring =>
  ['fi', 'fe', 'fc', 'fr', 'fip', 'fep', 'frp'].map(name => ring + '_' + name + '_hz'))]
const limit = 20_000

export async function workbookRows(bytes) {
  const book = await openWorkbook(new Blob([bytes]))
  const infoSheet = book.sheets.find(sheet => sheet.name.toUpperCase() === 'INFO')
  const info = new Map()
  let infoRows = 0
  if (infoSheet) for (const { fields } of book.rows(infoSheet.name)) {
    if (++infoRows > limit) throw new Error('20 000 мөр хүртэл. / Limit 20,000 rows.')
    if (label(fields[0])) info.set(label(fields[0]), fields[1])
  }
  const model = Object.fromEntries(Object.entries(MODEL_FIELDS).map(([name, key]) => [key, info.get(name)]))
  const source = label(info.get('SKF эх сурвалж'))
  const ids = Object.fromEntries(rings.map(ring => [ring, new Set()]))
  const rows = []
  for (const { name: sheet } of book.sheets) {
    if (sheet === infoSheet?.name) continue
    const records = book.rows(sheet)
    const header = records.next().value?.fields ?? []
    const columns = header.map(value => label(value).toLowerCase())
    const standard = hasCatalogColumns(columns)
    const native = label(model.manufacturer).toUpperCase() === 'SKF' && nativeColumns.every(key => columns.includes(key))
    if (!standard && !native) continue
    const named = columns.filter(Boolean)
    if (new Set(named).size !== named.length) throw new Error(sheet + ' · Давхардсан багана. / Duplicate column.')
    for (const { fields, row } of records) {
      if (!fields.some(value => label(value))) continue
      if (rows.length >= limit) throw new Error('20 000 мөр хүртэл. / Limit 20,000 rows.')
      let values
      if (standard) values = Object.fromEntries(columns.map((key, i) => [key, fields[i]]))
      else {
        values = { ...model, speed_rpm: fields[columns.indexOf('speed_rpm')] }
        frequencyFields.forEach((key, i) => { values[key] = fields[columns.indexOf(nativeColumns[i + 1])] })
        for (const ring of rings) {
          const id = label(fields[columns.indexOf(ring + '_source_id')])
          if (id) ids[ring].add(id)
        }
      }
      rows.push({ sheet, row, location: sheet + ' · ' + row, values })
    }
  }
  if (!rows.length) throw new Error('Excel файлд каталогийн өгөгдлийн хуудас олдсонгүй. / No bearing data sheet was found.')
  return { rows, metadata: {
    source_url: /^https?:\/\//i.test(source) ? source : '',
    retrieved_at_utc: label(info.get('Өгөгдөл авсан цаг, UTC')).replace(/^UTC:\s*/, ''),
    speed_step_rpm: label(info.get('Хурдны алхам, r/min')),
    inner_source_id: [...ids.inner].join(', '),
    outer_source_id: [...ids.outer].join(', '),
  } }
}
