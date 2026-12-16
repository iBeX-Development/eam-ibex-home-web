export const kinds = ['fi', 'fe', 'ftf', 'bsf', 'bpfi', 'bpfo', 'bdf']
export const frequencyFields = ['inner', 'outer'].flatMap(ring => kinds.map(key => ring + '_' + key + '_hz'))
const numericModelFields = ['bore_mm', 'outer_diameter_mm', 'width_mm', 'limiting_speed_rpm', 'reference_speed_rpm',
  'inner_ftf_order', 'outer_ftf_order', 'bsf_order', 'bpfi_order', 'bpfo_order']
export const csvModelFields = ['bearing_type', 'source_subtype', ...numericModelFields]
const modelFields = ['manufacturer', 'designation', ...csvModelFields, 'speed_min_rpm', 'speed_max_rpm', 'speed_step_rpm',
  'row_count', 'frequency_unit', 'frequency_method', 'source_url', 'source_workbook', 'source_workbook_sha256',
  'inner_source_id', 'outer_source_id', 'catalog_page', 'calculator_url', 'retrieved_at_utc']
export const catalogCsvHeader = ['manufacturer', 'designation', 'speed_rpm', ...frequencyFields, 'source_sheet', 'source_row', ...csvModelFields].join(',')
export const bearingModelMetadata = model => Object.fromEntries(modelFields.filter(key => model[key] != null && model[key] !== '')
  .map(key => [key, model[key]]))
export const modelKey = (brand, model) => JSON.stringify([brand.toLowerCase(), model.toLowerCase()])
export const label = value => String(value ?? '').trim().replace(/\s+/g, ' ')

export const ringLabels = { inner: 'Дотор цагираг эргэнэ', outer: 'Гадна цагираг эргэнэ' }
export const ringOffset = ring => ring === 'inner' ? 1 : 8
export const exceedsBearingLimit = (model, rpm) => Number(model.limiting_speed_rpm) > 0 && rpm > Number(model.limiting_speed_rpm)

export function catalogReference(model, row, ring, uploadId) {
  const start = ringOffset(ring)
  const frequencies = kinds.map((kind, i) => ({ name: ['fi', 'fe'].includes(kind) ? 'F' + kind[1] : kind.toUpperCase(), hz: row[start + i] }))
  const name = model.manufacturer + ' ' + model.designation
  const location = [model.source_workbook, row[15] || 'CSV', 'мөр ' + row[16]].filter(Boolean).join(' · ')
  const source = [name, row[0] + ' RPM', ringLabels[ring], location].join(' · ')
  const markers = frequencies.slice(2).filter(entry => entry.hz > 0)
    .map(entry => ({ ...entry, kind: 'bearing', source, uncertaintyHz: null }))
  return { selection: { id: model.id, uploadId: uploadId || null, rpm: row[0], ring },
    label: name, ring: ringLabels[ring], rpm: row[0], source: model.source_workbook, row: row[16], sheet: row[15],
    model: bearingModelMetadata(model), frequencies, markers }
}

export async function resolveCatalogModel(selection, lookup) {
  const { id, uploadId, ring } = selection
  if (typeof id !== 'string' || !id || id.length > 350 || (uploadId != null && !/^[a-f0-9]{64}$/.test(uploadId)) ||
      !Object.hasOwn(ringLabels, ring)) throw new Error('Каталогийн загвар эсвэл эргэх цагираг буруу байна.')
  const model = await lookup(id, uploadId)
  if (!model) throw new Error('Каталогийн загвар олдсонгүй.')
  return model
}

export function catalogAtRpm(model, selection, rpm) {
  if (exceedsBearingLimit(model, rpm)) return { issue: 'Энэ RPM үйлдвэрлэгчийн хязгаараас их байна.' }
  const row = model.rows?.find(item => item[0] === rpm)
  if (!row) return { issue: 'Энэ RPM-д каталогийн лавлах утга байхгүй.' }
  const reference = catalogReference(model, row, selection.ring, selection.uploadId)
  if (!reference.markers.length) return { issue: 'Энэ мөрөнд шинжилгээнд ашиглах давтамж байхгүй.' }
  return { reference }
}

export async function resolveCatalogReference(selection, lookup) {
  const { rpm } = selection
  if (!Number.isFinite(rpm) || rpm <= 0) throw new Error('Каталогийн RPM буруу байна.')
  const model = await resolveCatalogModel(selection, lookup)
  const { reference, issue } = catalogAtRpm(model, selection, rpm)
  if (issue) throw new Error(issue)
  return reference
}

function csvRows(input) {
  const rows = []
  let cells = [], cell = '', quoted = false
  for (let i = 0; i < input.length; i++) {
    const char = input[i]
    if (char === '"') {
      if (quoted && input[i + 1] === '"') { cell += char; i++ }
      else quoted = !quoted
    } else if (!quoted && (char === ',' || char === '\n' || char === '\r')) {
      cells.push(cell)
      cell = ''
      if (char !== ',') {
        if (cells.some(value => value.trim())) rows.push(cells)
        cells = []
        if (char === '\r' && input[i + 1] === '\n') i++
      }
    } else cell += char
  }
  if (quoted) throw new Error('CSV-ийн хаалтын хашилт дутуу байна.')
  if (cell || cells.length) rows.push([...cells, cell])
  return rows
}

const requiredColumns = ['manufacturer', 'designation', 'speed_rpm']
export const catalogMimeType = filename => /\.xlsx$/i.test(filename)
  ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : 'text/csv; charset=utf-8'

export function hasCatalogColumns(names) {
  return requiredColumns.every(key => names.includes(key)) && frequencyFields.some(key => names.includes(key))
}

export async function parseBearingImport({ filename, base64, source, sourceUrl }) {
  source = label(source)
  sourceUrl = label(sourceUrl)
  if (!/\.(csv|xlsx)$/i.test(filename || '') || !source || source.length > 250 || sourceUrl.length > 2048) {
    throw new Error('CSV эсвэл XLSX файл болон эх баримтын нэр оруулна уу.')
  }
  if (sourceUrl && !/^https?:\/\//i.test(sourceUrl)) throw new Error('Эх баримтын холбоос http эсвэл https байна.')
  if (typeof base64 !== 'string' || !base64.length || base64.length > 2_800_000) throw new Error('Нэг каталогийн файл 2 MiB хүртэл байна.')
  const bytes = Uint8Array.from(atob(base64), char => char.charCodeAt(0))
  if (bytes.length > 2 * 1024 * 1024) throw new Error('Нэг каталогийн файл 2 MiB хүртэл байна.')
  const xlsx = /\.xlsx$/i.test(filename)
  let rows, metadata
  if (xlsx) {
    const { workbookRows } = await import('./bearing-xlsx.mjs')
    const workbook = await workbookRows(bytes)
    rows = workbook.rows
    metadata = workbook.metadata
  } else {
    const [header, ...data] = csvRows(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
    rows = catalogTableRows(header, data)
  }
  const groups = new Map()
  const numeric = value => /^\d+(\.\d+)?([eE][+-]?\d+)?$/.test(value) ? Number(value) : NaN
  const missing = value => !value || /^(n\.?a\.?|null)$/i.test(value)
  for (const { values, location, sheet, row } of rows) {
    const get = key => label(values[key])
    const brand = get('manufacturer'), model = get('designation'), rpm = numeric(get('speed_rpm'))
    const hz = frequencyFields.map(key => {
      const value = get(key)
      return missing(value) ? null : numeric(value)
    })
    if (!brand || !model || brand.length > 100 || model.length > 160 ||
        !(rpm > 0 && Number.isFinite(rpm)) || hz.some(value => value !== null && !Number.isFinite(value))) {
      throw new Error(`${location} · Брэнд, загвар, RPM эсвэл давтамж буруу байна.`)
    }
    const id = modelKey(brand, model)
    if (!groups.has(id)) groups.set(id, {
      id, manufacturer: brand, designation: model, source_workbook: filename,
      frequency_method: source, source_url: sourceUrl, speeds: new Set(), rows: []
    })
    const group = groups.get(id)
    for (const key of csvModelFields) {
      const input = get(key)
      if (missing(input)) continue
      const value = numericModelFields.includes(key) ? numeric(input) : input
      if (typeof value === 'number' ? !(Number.isFinite(value) && value > 0) : value.length > 250) {
        throw new Error(`${location} · ${key} буруу байна.`)
      }
      if (Object.hasOwn(group, key) && group[key] !== value) throw new Error(`${brand} ${model} · ${key} өөр утгатай давхардаж байна.`)
      group[key] = value
    }
    if (group.speeds.has(rpm)) throw new Error(`${brand} ${model} · ${rpm} RPM давхардаж байна.`)
    group.speeds.add(rpm)
    group.rows.push([rpm, ...hz, sheet || get('source_sheet'), sheet ? row : (get('source_row') || row)])
  }
  return [...groups.values()].map(({ rows, ...model }) => {
    delete model.speeds
    rows.sort((a, b) => a[0] - b[0])
    return { ...metadata, ...model, source_url: model.source_url || metadata?.source_url || '', frequency_unit: 'Hz', row_count: rows.length, speed_min_rpm: rows[0][0], speed_max_rpm: rows.at(-1)[0], rows }
  })
}

export function catalogTableRows(header, data, sheet = '') {
  const names = header?.map(value => label(value).toLowerCase()) ?? []
  if ((!sheet && !data.length) || new Set(names).size !== names.length || !hasCatalogColumns(names)) {
    throw new Error('Каталогт manufacturer, designation, speed_rpm ба дор хаяж нэг давтамжийн багана шаардлагатай.')
  }
  return data.flatMap((cells, index) => {
    if (sheet && cells.every(value => !label(value))) return []
    const row = index + 2
    const location = (sheet || 'CSV') + ' · ' + row
    if (!sheet && cells.length !== names.length) throw new Error(location + ' · Баганын тоо зөрж байна.')
    return [{ sheet, row, location, values: Object.fromEntries(names.map((key, i) => [key, cells[i]])) }]
  })
}
