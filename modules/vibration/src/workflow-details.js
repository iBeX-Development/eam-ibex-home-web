const step = (id, title, detail, links = {}) => ({ id, title, ...detail, ...links });

export const workflowDetails = {
  iot: [
    step('bind', ['Мэдрэгч холбох','Link a sensor'], {
      input:['Төхөөрөмж, цэг, мэдрэгчийн ID эсвэл DevEUI, gateway ID.','Equipment, point, device ID or DevEUI and gateway ID.'],
      check:['Ажлын орчинд мэдрэгч давхардсан эсэхийг шалгана.','Check for an existing registration in this workspace.'],
      action:['Илгээх хугацаа, нэгж, босгыг тохируулж, үүссэн түлхүүрийг дамжуулагчид хадгална.','Configure the interval and thresholds. Store the one-time key on the gateway.'],
      output:['Нэг цэгт холбосон мэдрэгч.','A sensor bound to a measurement point.']
    }),
    step('accept', ['Багц хүлээн авах','Receive a packet'], {
      input:['HTTPS хүсэлт эсвэл хадгалсан JSON, JSONL багц.','An HTTPS uplink or a queued JSON or JSONL file.'],
      check:['Эрх, ID, хэмжсэн цаг, тэнхлэг, нэгж, давхардал, долгионы хэшийг шалгана.','Check authorization, IDs, timestamp, axes, units, duplicates and waveform digest.'],
      action:['Алдааг засаж дахин илгээнэ. Хадгалсан тухай хариу иртэл эхийг хадгална.','Correct invalid messages and retry. Retain the source until acknowledged.'],
      output:['Эх бичлэг ба чанарын тэмдэглэгээ.','Source recording and quality flags.']
    }),
    step('intake', ['Оролт ба Дата руу дамжуулах','Forward to Inputs & Data'], {
      input:['Бүртгэлтэй цэгийн тренд эсвэл XYZ долгион.','A trend or XYZ waveform from a registered point.'],
      check:['Төхөөрөмж, цэг, багцын дугаарыг тулгана.','Match the equipment, point and packet ID.'],
      action:['Оролтыг нэг удаа бүртгэж, эх сурвалж болон чанарын тэмдэглэгээг хадгална.','Register one input and retain its source and quality flags.'],
      output:['Оролт ба Дата хэсэгт харагдах IoT багц.','An IoT packet visible in Inputs & Data.']
    }, {flow:'input',branches:[
      step('telemetry',['Трендийг хянах','Monitor trends'],{
        input:['RMS, оргил, температур эсвэл RPM.','RMS, peak, temperature or RPM.'],
        check:['Багцын цаг, эх сурвалж, чанарыг нягтална.','Check timing, origin and quality.'],
        action:['Мониторингт мэдрэгчийн түүхийг нээнэ.','Open sensor history in Monitoring.'],
        output:['Хугацааны тренд. Сургалт болон FFT-д XYZ долгион хэрэгтэй.','Trend over time. FFT and training require raw XYZ samples.']
      },{condition:['Тоон үзүүлэлт','Metrics'],flow:'monitoring',open:'/monitoring'}),
      step('quick-spectrum',['Спектрийн шинжилгээ ажиллуулах','Run spectrum analysis'],{
        input:['Нэг багцын X, Y, Z сувгаас нэг буюу хэд хэдэн сувгийг сонгоно.','One or more axes from the same XYZ capture.'],
        check:['Долгионы бүрэн бүтэн байдал, дээжлэлтийн давтамж, нэгжийг шалгана. Хадгалсан хэмжилтийг дахин ашиглана.','Verify waveform integrity, sample rate and units. Reuse an existing measurement.'],
        action:['«Өгөгдөл сонгох» товчоор багцаа нээгээд сувгаа сонгоно. «Спектрийн шинжилгээ ажиллуулах» товчийг дарна.','Choose Select data, select a capture and its axes, then run spectrum analysis.'],
        output:['FFT, PSD болон хугацааны долгион. Сүүлийн үр дүнг ерөнхий урсгалаас дахин нээнэ.','FFT, PSD and waveform. Reopen the latest result on the overview flow.']
      },{condition:['XYZ долгион','XYZ waveform'],flow:'analysis',role:'operator'}),
      step('xyz',['Хадгалсан XYZ сонгох','Choose saved XYZ'],{
        input:['Хүлээн авсан XYZ долгион.','Received XYZ waveform.'],
        check:['Оролт, чанарын шалгалт, хэмжилтийн бүртгэлийг дарааллаар дамжина.','Data goes through intake, quality checks and measurement storage.'],
        action:['Хадгалсан бичлэгээ сонгож, суваг, төлөв, бүлгээ нягтална.','Select a stored capture and check its channel, condition and group.'],
        output:['Сургалтад ашиглах хэмжилт.','A measurement for training.']
      },{condition:['Шалгасан долгион','Checked waveform'],flow:'measurements',role:'operator',open:'/research?tab=training&source=iot'})
    ]})
  ],
  input: [
    step('source', ['Эх өгөгдөл сонгох', 'Choose the source'], {
      input: ['Хэмжилтийн файл, хавтас эсвэл жишиг CSV.', 'A measurement file, folder, or reference CSV.'],
      check: ['Систем форматыг таньж, багцын файл эсвэл хүснэгтийн хуудсыг тус тусад нь жагсаана.', 'The system detects the format and lists each file or workbook sheet.'],
      action: ['Импортлох оролтоо сонгоод урьдчилж харах цонхыг нээнэ.', 'Select the entries to import and open the preview.'],
      output: ['Зураглал тохируулах оролтын жагсаалт.', 'A list of inputs ready for mapping.'],
    }, { branches: [
      step('automatic', ['IoT оролт','IoT input'], {
        input:['Мэдрэгчийн илгээсэн багц.','A packet from a linked sensor.'],
        check:['Трендийн нэгж, XYZ дохионы давтамж, дээжийн тоо, хэшийг шалгана.','Validate trend units, XYZ sample rate, sample count and hash.'],
        action:['Сувгийг автоматаар оноож, чанарын төлөвийг тэмдэглэнэ.','Map channels automatically and assign a quality status.'],
        output:['Эх багцтайгаа холбогдсон хэмжилт.','A measurement linked to the source packet.']
      }, {condition:['IoT багц ирсэн','IoT packet received'],flow:'quality'}),
      step('manual', ['Гараар хэмжилт бүртгэх', 'Enter a manual reading'], {
        input: ['Багажаас уншсан RMS зэрэг утга, нэгж, огноо, цэг.', 'A reading such as RMS, its unit, time, and measurement point.'],
        check: ['Огноо, тоон утга, хэмжигдэхүүн ба цэгийн бүрдлийг шалгана.', 'The system checks the time, numeric value, quantity, and point.'],
        action: ['Гараар бүртгэх маягтыг бөглөж хадгална.', 'Complete and save the manual entry form.'],
        output: ['Хэмжилтийн санд хадгалсан нэгтгэсэн үзүүлэлт.', 'A summary reading saved in the measurement library.'],
      }, { condition: ['Утгыг гараар оруулах үед', 'When entering a value by hand'], flow: 'measurements' }),
    ] }),
    step('mapping', ['Дохио, багана, нэгжийг оноох', 'Assign signal, columns, and units'], {
      input: ['Файлын толгой мөр, эхний дээжүүд, өгөгдлийн төрөл.', 'Headers, initial samples, and the input type.'],
      check: ['Долгион, спектр, PSD-д тохирох багана ба нэгжийг урьдчилж харуулна.', 'The preview shows mapped columns and units for waveform, spectrum, or PSD inputs.'],
      action: ['Толгой мөр, хугацаа эсвэл давтамжийн багана, суваг, чиглэл, нэгжийг баталгаажуулна.', 'Confirm the header, time or frequency column, channels, directions, and units.'],
      output: ['Сонгосон файл бүрийн импортын зураглал.', 'An import mapping for each selected file.'],
    }),
    step('session', ['Төхөөрөмж, цэг, сессийг сонгох', 'Choose equipment, point, and session'], {
      input: ['Төхөөрөмжийн бүртгэл ба хэмжилтийн цэгүүд.', 'Equipment records and their measurement points.'],
      check: ['Цэг болон сессийн нэр, хэмжсэн огноо, цаг бүрдсэн эсэхийг шалгана.', 'The system checks the point, session name, and measurement time.'],
      action: ['Байгаа сессийг сонгох эсвэл хэмжсэн цаг, ажиллагааны горим, ачааллаар шинэ сесс тодорхойлно.', 'Select an existing session or define a new one with time, operating mode, and load.'],
      output: ['Оролт бүрийг холбох төхөөрөмж, цэг, сесс.', 'The equipment, point, and session for each input.'],
    }),
    step('evidence', ['Дагалдах мэдээллийг холбох', 'Link supporting information'], {
      input: ['Мэдрэгчийн ID, бэхэлгээ, калибровкийн гэрчилгээ, эх нотолгоо.', 'Sensor ID, mounting, calibration certificate, and source evidence.'],
      check: ['Бүртгэлтэй гэрчилгээг цэгийн хүрээнд санал болгож, эхийн SHA-256 хэшийг харуулна.', 'The app lists certificates for the point and displays the source SHA-256 hash.'],
      action: ['Боломжтой гэрчилгээ болон холбогдох хавсралтыг сонгоно.', 'Select the available certificate and relevant attachments.'],
      output: ['Эх файлтай холбоотой хэмжилтийн нөхцөл ба нотолгоо.', 'Measurement context and evidence tied to the original source.'],
    }, { branches: [
      step('speed-file', ['Дагалдах RPM файлыг холбох', 'Link a companion RPM file'], {
        input: ['Долгионы файл болон тусдаа бүртгэсэн эргэлтийн хурд.', 'A waveform file and a separately recorded speed signal.'],
        check: ['Дохионы зураглалд хурдны багана байгаа эсэх, хоёр эхийн цагийн уялдааг шалгана.', 'The mapping checks for an existing speed column and validates time alignment.'],
        action: ['Дагалдах RPM файлыг сонгож, шаардлагатай бол цагийн зөрүүг секундээр оруулна.', 'Choose the companion RPM file and enter a time offset in seconds when needed.'],
        output: ['Долгионтой холбож шалгах RPM мэдээлэл.', 'RPM information linked for validation with the waveform.'],
      }, { condition: ['Хурд тусдаа файлд хадгалагдсан үед', 'When speed is recorded in a separate file'] }),
    ] }),
    step('submit', ['Сонгосон оролтыг шалгуулах', 'Submit selected entries for validation'], {
      input: ['Зураглал, сесс, дагалдах мэдээлэлтэй сонгосон оролтууд.', 'Selected inputs with mapping, session, and supporting information.'],
      check: ['Багцын сонгосон оролт бүрээр шалгалт эхлүүлнэ.', 'Validation starts for each selected entry in the batch.'],
      action: ['Сонгосныг шалгаж хадгалах товчийг дарна.', 'Use Validate and save selected.'],
      output: ['Чанарын шалгалтын үр дүн оролт тус бүрээр гарна.', 'Each input receives a validation result.'],
    }, { flow: 'quality' }),
  ],

  quality: [
    step('structure', ['Файлын бүтэц ба утгыг шалгах', 'Check structure and numeric values'], {
      input: ['Эх файл, толгой мөр, оноосон багана, оролтын төрөл.', 'Source file, header, mapped columns, and input type.'],
      check: ['Формат, мөр, тоон утга болон файлын хязгаарыг шалгана.', 'Validation checks the format, rows, numeric values, and file limits.'],
      action: ['Алдаа заасан мөр, багана, эхийг урьдчилж харах хэсгээс тулгана.', 'Use the preview to inspect any reported row or column.'],
      output: ['Хугацаа эсвэл давтамжийн тэнхлэгийг шалгах оролт.', 'Inputs ready for time- or frequency-axis checks.'],
    }),
    step('timebase', ['Хугацааны багана байгаа юу?', 'Is there a time column?'], {
      input: ['Долгионы хугацааны багана, хугацааны нэгж эсвэл эхийн Fs.', 'The waveform time column, its unit, or a declared sample rate.'],
      check: ['Хугацаа өсөх дараалалтай эсэх, дээжлэлтийн алхам ба тасалдлыг шалгана.', 'Validation checks time ordering, sample spacing, and gaps.'],
      action: ['Хугацааны багана байгаа бол тухайн багана, секунд эсвэл миллисекундын нэгжийг баталгаажуулна.', 'If a time column exists, confirm its mapping and its unit in seconds or milliseconds.'],
      output: ['Дээжүүдийн хугацааны суурь ба дээжлэлтийн давтамж.', 'A timebase and sample rate for the waveform.'],
    }, { nextLabel: ['Хугацааны суурь хүчинтэй', 'Timebase is valid'], branches: [
      step('declared-rate', ['Эх сурвалжаар баталгаажсан Fs оруулах', 'Enter a verified sample rate'], {
        input: ['Хугацааны баганагүй долгион ба эх сурвалжийн дээжлэлтийн давтамж.', 'A waveform without a time column and its documented sample rate.'],
        check: ['Эерэг Fs оруулсан эсэхийг шалгана. Энэ утга хугацааны суурь болон давтамжийн тэнхлэгт нөлөөлнө.', 'A positive sample rate is required. It sets the timebase and affects the frequency axis.'],
        action: ['Файлын тайлбар эсвэл төхөөрөмжийн бүртгэлээс Fs-ийг баталгаажуулж, Hz-ээр оруулна.', 'Verify the rate against the source or device record and enter it in Hz.'],
        output: ['Дахин шалгах боломжтой хугацааны суурь.', 'A declared timebase ready for revalidation.'],
      }, { condition: ['Долгионд хугацааны багана байхгүй', 'Waveform has no time column'], returnTo: 'timebase' }),
      step('frequency-axis', ['Давтамжийн тэнхлэгийг шалгах', 'Check the frequency axis'], {
        input: ['Импортолсон спектр эсвэл PSD-ийн давтамж ба утгын багана.', 'Frequency and value columns from an imported spectrum or PSD.'],
        check: ['Давтамжийн нэгж, утгын дараалал, спектр ба PSD-ийн нэгжийг шалгана.', 'Validation checks the frequency units, ordering, and the spectrum or PSD units.'],
        action: ['Давтамжийн багана, Hz болон хэмжигдэхүүний нэгжийг тулгана.', 'Verify the frequency column, Hz, and measurement units.'],
        output: ['Давтамжийн өгөгдөлд тохирох шинжилгээний боломж.', 'Analysis methods compatible with the frequency-domain input.'],
      }, { condition: ['Спектр эсвэл PSD импортолсон', 'Imported spectrum or PSD'], goTo: 'calibration' }),
    ] }),
    step('calibration', ['Нэгж, калибровкийг нягтлах', 'Check units and calibration'], {
      input: ['Сувгийн нэгж, мэдрэгч, хэмжилтийн цэг ба гэрчилгээ.', 'Channel units, sensor, measurement point, and certificate.'],
      check: ['Сонгосон гэрчилгээ цэг, мэдрэгч, нэгж ба хэмжилтийн нөхцөлд тохирохыг шалгана.', 'The system checks applicable calibration against the point, sensor, unit, and measurement conditions.'],
      action: ['Нэгжийг зөв оноож, тохирох гэрчилгээ байвал холбоно.', 'Assign the correct units and link an applicable certificate when available.'],
      output: ['Чанарын тэмдэглэл ба зөвшөөрөгдөх боловсруулалтын хүрээ.', 'Quality flags and the supported processing scope.'],
    }),
    step('decision', ['Оролт шалгалт давсан уу?', 'Did the input pass validation?'], {
      input: ['Файл, зураглал, дээжлэлт, калибровк, RPM-ийн шалгалтын дүн.', 'Results for the source, mapping, sampling, calibration, and RPM checks.'],
      check: ['Хадгалалтыг хаах алдаа ба хадгалсны дараа харуулах анхааруулгыг ялгана.', 'The system distinguishes blocking errors from warnings shown on saved records.'],
      action: ['Алдааны тайлбар, мөр, тохиргоог харна. Анхааруулгатай бол боломжтой шинжилгээг шалгана.', 'Read the issue and its row or field. Where a warning appears, check the available analysis methods.'],
      output: ['Бэлэн оролт хадгалагдана. Засвар шаардсан оролт буцаагдана.', 'Valid inputs are saved. Inputs needing correction return for review.'],
    }, { nextLabel: ['Тэнцсэн', 'Passed'], branches: [
      step('correct', ['Алдаатай зураглал, эхийг засах', 'Correct the mapping or source'], {
        input: ['Системийн заасан алдааны код, мөр, талбар эсвэл файл.', 'The reported issue code, row, field, or file.'],
        check: ['Өөрчлөлтийн дараа тухайн оролтын шалгалтыг дахин явуулна.', 'Validation reruns for that entry after correction.'],
        action: ['Зөв багана, нэгж, Fs эсвэл эх файлыг оруулж дахин шалгуулна.', 'Correct the columns, units, sample rate, or source file and resubmit.'],
        output: ['Шинэ шалгалтын дүн.', 'A fresh validation result.'],
      }, { condition: ['Хадгалалтыг хаах алдаа гарсан', 'A blocking error was found'], returnTo: 'structure' }),
    ] }),
    step('saved', ['Хадгалсан хэмжилт ба боломжууд', 'Saved measurement and available methods'], {
      input: ['Шалгалт давсан оролт.', 'An input that passed validation.'],
      check: ['Систем дээжийн тоо, Fs, боломжтой шинжилгээ, анхааруулга болон эхийн хэшийг харуулна.', 'The result lists sample count, rate, available methods, quality warnings, and source hash.'],
      action: ['Бичлэг нээх эсвэл шинжилгээнд нээх үйлдлийг сонгоно.', 'Open the record or send it to analysis.'],
      output: ['Дахин ашиглах боломжтой хэмжилтийн бичлэг.', 'A reusable measurement record.'],
    }, { flow: 'measurements' }),
  ],

  measurements: [
    step('find', ['Хэмжилт хайж, шүүх', 'Find and filter measurements'], {
      input: ['Хадгалсан хэмжилтүүд, төхөөрөмж, цэг, огноо, сесс.', 'Saved measurements, equipment, points, dates, and sessions.'],
      check: ['Сонгосон шүүлтэд тохирох бичлэгүүдийг жагсааж, чанарын төлөв ба файлыг харуулна.', 'Matching records are listed with their source file and quality status.'],
      action: ['Төхөөрөмж, цэг, хугацаа, чанараар шүүх эсвэл нэрээр хайна.', 'Filter by equipment, point, date, or quality, or search by name.'],
      output: ['Хамаарах хэмжилтүүдийн жагсаалт.', 'A shortlist of relevant measurements.'],
    }, { branches: [
      step('manage-measurements', ['Шилжүүлэх, архивлах, устгах', 'Move, archive or delete'], {
        input: ['Нэг мөрийн ⋯ цэсийг нээх эсвэл хэд хэдэн хэмжилт чагтална.', 'Open ⋯ for one record or check several rows.'],
        check: ['«Бүгдийг сонгох» нь шүүлтэд таарсан бүх хуудсыг хамарна. Тоо, файлын нэрсийг шалгана.', 'Select all includes every page matching your filters. Check the count and filenames.'],
        action: ['Шилжүүлэхдээ хавтас эсвэл төхөөрөмж, цэгээ сонгоно. Архивлах, устгахдаа сонголтоо баталгаажуулна.', 'Choose a folder or equipment and point for a move. Confirm archiving or moving to Trash.'],
        output: ['«Архив» эсвэл «Хогийн сав» дотроос сэргээнэ. Хэмжилтийн дэлгэрэнгүйд үйлдлийн түүх хадгалагдана.', 'Restore from Archive or Trash. Measurement details show the change history.'],
      }, { condition: ['Хэмжилтүүдийг цэгцлэх', 'Organize measurements'], role: 'operator', open: '/measurements' }),
    ] }),
    step('record', ['Бичлэгийн дэлгэрэнгүйг нээх', 'Open the measurement record'], {
      input: ['Нэг хэмжилт ба холбоотой эх файл, сесс, суваг.', 'One measurement and its source, session, and channels.'],
      check: ['Бичлэгийн мета өгөгдөл, чанар, оролтын хувилбаруудыг харуулна.', 'The record shows metadata, quality findings, and input revisions.'],
      action: ['Суваг, чиглэл, нэгж болон оролтын хувилбарыг нягтална.', 'Check the channels, directions, units, and input revision.'],
      output: ['Шинжилгээнд ашиглах боломжтой тодорхой бичлэг.', 'A specific and traceable record for analysis.'],
    }, { branches: [
      step('original-file', ['Эх файл татах', 'Download the uploaded source'], {
        input: ['Эх файлаа хадгалсан хэмжилтийн бичлэг.', 'A measurement with its original source on record.'],
        check: ['Тухайн бичлэгтэй холбоотой эх файлыг ашиглана.', 'The download uses the source attached to the selected record.'],
        action: ['Эх файл татах үйлдлийг сонгоно.', 'Choose the source file download.'],
        output: ['Импортлохдоо ашигласан эх файл.', 'The original uploaded file.'],
      }, { condition: ['Эх өгөгдөл хэрэгтэй', 'The original data is needed'] }),
      step('mapping-revision', ['Импортын зураглалыг засах', 'Revise the import mapping'], {
        input: ['Хадгалсан эх файл ба идэвхтэй оролтын хувилбар.', 'A stored source file and the current input revision.'],
        check: ['Шинэ зураглалыг эх файл дээр дахин шалгаж, хувилбар болгон бүртгэнэ.', 'The revised mapping is revalidated against the source and recorded as a revision.'],
        action: ['Зөв суваг, нэгж, хугацаа эсвэл Fs-ийг тодорхойлж шинэ хувилбар хадгална.', 'Correct the channels, units, time mapping, or sample rate and save a revision.'],
        output: ['Дараагийн шинжилгээнд сонгох оролтын хувилбар.', 'A revised input for the next analysis.'],
      }, { condition: ['Импортын зураглал засвар шаардсан', 'The input mapping needs correction'], flow: 'input' }),
    ] }),
    step('select', ['Хэмжилтүүдийг сонгох', 'Select measurements to compare'], {
      input: ['Шүүлтээр олдсон хэмжилтүүд.', 'The filtered measurement records.'],
      check: ['Жагсаалтаас шинжилгээнд хамт нээх зургаа хүртэл хэмжилт сонгож болно.', 'The selection supports up to six measurements for joint analysis.'],
      action: ['Харьцуулах бичлэгүүдээ чагтална. Шинжлэх сувгаа дараагийн цонхонд сонгоно.', 'Check the records to compare. Select the channels in the analysis workspace.'],
      output: ['Шинжилгээнд дамжуулах хэмжилтийн багц.', 'A selected set of measurements for analysis.'],
    }, { branches: [
      step('select-training',['Сургалтад сонгох','Select for training'],{
        input:['Хадгалсан файл эсвэл IoT долгион.','File or IoT waveform.'],
        check:['Бичлэгийн хувилбар, нэгж, Fs, чиглэл болон чанарыг шалгана.','Check revision, units, rate, axis and quality.'],
        action:['Бичлэгээ чагтлаад «Сургалтад сонгох» товч дарна.','Check records and choose Select for training.'],
        output:['Сонгосон хэмжилттэй сургалтын жагсаалт.','Training list with selected recordings.']
      },{condition:['Загвар сургах','Train a model'],flow:'datasets',role:'operator',open:'/measurements'}),
      step('converted-xlsx', ['Хөрвүүлсэн Excel татах', 'Download converted Excel'], {
        input: ['Нэг хэмжилт эсвэл жагсаалтаас сонгосон хэд хэдэн хэмжилт.', 'One measurement or several selected records.'],
        check: ['Экспорт нь хэмжилтийн өгөгдөл ба боломжтой хөрвүүлсэн цувааг ашиглана.', 'The export uses measurement data and available converted series.'],
        action: ['Тухайн мөрийн Ангилал хэсгээс эсвэл сонгосон хэмжилтүүдийн экспортын товчоор татна.', 'Use the download in the record’s Classification section or the selected-record export.'],
        output: ['Хөрвүүлсэн хэмжилтийн Excel файл.', 'An Excel workbook of converted measurement data.'],
      }, { condition: ['Хөрвүүлсэн хэмжилт татах', 'Converted measurement data is needed'], flow:'excel',open:'/measurements' }),
    ] }),
    step('open-analysis', ['Шинжилгээнд хамт нээх', 'Open together in analysis'], {
      input: ['Сонгосон хэмжилтийн жагсаалт.', 'The selected measurements.'],
      check: ['Сонголтыг шинжилгээний ажлын орчинд дамжуулна.', 'The selected records are passed to the analysis workspace.'],
      action: ['Шинжилгээнд нээх үйлдлийг сонгоно.', 'Choose Open in analysis.'],
      output: ['Арга ба суваг сонгох шинжилгээний оролт.', 'Inputs ready for method and channel selection.'],
    }, { flow: 'analysis', branches: [
      step('trend', ['Тренд харах','View trends'], {
        input:['Хурд, хурдатгал, температур эсвэл эргэлтийн хурд.','Velocity, acceleration, temperature or speed.'],
        check:['Бодит хэмжилт, түүхэн болон туршилтын өгөгдлийг ялгана.','Distinguish live, historical and example data.'],
        action:['Хугацааны өөрчлөлтийг харьцуулна.','Compare readings over time.'],
        output:['Мониторингийн тренд. XYZ долгион байвал спектр тооцно.','A monitoring trend. Spectra require XYZ waveforms.']
      }, {condition:['IoT үзүүлэлт','IoT metrics'],flow:'monitoring'})
    ] }),
  ],

  analysis: [
    step('channels', ['Хэмжилт, сувгаа сонгох', 'Select measurements and channels'], {
      input: ['Хадгалсан бичлэг, оролтын хувилбар, суваг, нэгж.', 'Saved measurements, input revisions, channels, and units.'],
      check: ['Систем сонгосон сувгуудын эхийг болон хамтад нь ашиглаж болох шинжилгээний аргуудыг шалгана.', 'The system checks each channel source and common analysis methods.'],
      action: ['Харьцуулах хэмжилт, радиал эсвэл аксиал сувгуудаа сонгоно.', 'Choose the measurements and radial or axial channels to compare.'],
      output: ['Шинжилгээнд оруулах сувгуудын сонголт.', 'A set of input channels.'],
    }),
    step('method', ['Арга, DSP профайл, цонх тохируулах', 'Set methods, DSP profile, and window'], {
      input: ['Сувгийн дохионы төрөл, Fs, боломжтой аргууд ба профайл.', 'Channel signal types, sample rates, compatible methods, and profiles.'],
      check: ['FFT, PSD, долгион зэрэг аргыг оролттой тулгаж, сонгосон цонхны эхлэл ба төгсгөлийг шалгана.', 'Applicable methods and both bounds of a selected sample window are checked.'],
      action: ['MATLAB FFT-д 22 050 Гц, 5 секундээс багагүй бүтэн жигд бичлэг сонгоно. Эргэлтийн тэмдэглэгээнд хэмжсэн RPM хэрэглэнэ.', 'Select a DSP profile. MATLAB FFT requires a full uniform recording at 22,050 Hz for at least 5 s. Use measured RPM for rotation markers.'],
      output: ['Тооцооллын арга ба ашиглах дээжийн хүрээ.', 'The processing methods and data window.'],
    }, { branches: [
      step('incompatible', ['Суваг, аргын сонголтыг нягтлах', 'Review incompatible selections'], {
        input: ['Нийтлэг шинжилгээний аргагүй эсвэл цонхны тохиргоо дутуу сонголт.', 'Inputs without a common method, or incomplete window bounds.'],
        check: ['Нийлэмжтэй арга болон шаардлагатай утга бүрдсэн эсэхийг шалгана.', 'The system checks method compatibility and completion of required values.'],
        action: ['Ижил төрлийн өгөгдөлтэй сувгийг сонгох эсвэл тохиргоогоо засна.', 'Choose compatible input channels or correct the settings.'],
        output: ['Тооцоололд дахин шалгуулах сонголт.', 'A revised selection ready for validation.'],
      }, { condition: ['Арга нийцэхгүй эсвэл тохиргоо дутуу', 'Methods are incompatible or settings are incomplete'], returnTo: 'channels' }),
    ] }),
    step('speed', ['RPM ба холхивчны лавлагаа тохируулах', 'Set RPM and bearing reference'], {
      input: ['Хэмжсэн RPM, шинжилгээнд ашиглах RPM, холхивчны загвар ба цагираг.', 'Measured speed, the speed used in analysis, and the bearing model and ring.'],
      check: ['Хурдны эх сурвалжийг ялгаж, тухайн RPM ба цагирагт тохирох лавлагааг шалгана.', 'The workspace distinguishes speed sources and checks the reference for the selected speed and ring.'],
      action: ['Хэмжсэн хурдыг тулгаж, шаардлагатай үед хэрэглэсэн RPM болон каталогоос загвар сонгоно.', 'Verify the measured speed and choose the analysis RPM and catalogue model when needed.'],
      output: ['Гармоник ба холхивчны тэмдэглэгээний нөхцөл.', 'The inputs for harmonic and bearing markers.'],
    }, { branches: [
      step('reference', ['Загварын давтамжийг каталогоос харах', 'Look up the bearing frequencies'], {
        input: ['Холхивчны марк, загвар, RPM, цагираг.', 'Bearing brand, model, RPM, and ring.'],
        check: ['Үйлдвэрлэгчийн лавлагаанд тухайн хурд, цагирагийн мөр байгаа эсэхийг нягтална.', 'The catalogue verifies the manufacturer reference for the requested speed and ring.'],
        action: ['Холхивчны каталогт загвар, лавлагааны нөхцөлийг нээнэ.', 'Open the bearing model and reference conditions in the catalogue.'],
        output: ['Хэмжсэн оргилтой харьцуулах лавлах давтамж.', 'Reference frequencies to compare with measured peaks.'],
      }, { condition: ['Холхивчны лавлагаа хэрэгтэй', 'A bearing reference is needed'], flow: 'catalogue' }),
    ] }),
    step('compute', ['Тооцоолж, ажлын төлөвийг харах', 'Run analysis and check its status'], {
      input: ['Сонгосон сувгууд, DSP профайл, цонх ба хурдны тохиргоо.', 'Selected channels, profile, window, and speed settings.'],
      check: ['Систем шинжилгээний ажлыг үүсгэж, дараалал, гүйцэтгэл, үр дүн эсвэл алдааг харуулна.', 'The app creates a job and shows queue, run status, results, or failure details.'],
      action: ['Шинжилгээг ажиллуулж, дууссан үр дүнг нээнэ. Алдаа гарвал ажлын мэдэгдлийг шалгана.', 'Run the analysis and open the completed result. Review the job message if it fails.'],
      output: ['Хадгалсан шинжилгээ ба дүрслэх цуваанууд.', 'A saved run with plottable series.'],
    }),
    step('evidence', ['График ба нотолгоог нягтлах', 'Inspect plots and evidence'], {
      input: ['Долгион, FFT, PSD, спектрийн оргил ба зурвасын утга.', 'Waveforms, FFT, PSD, spectral peaks, and band values.'],
      check: ['Холбогдох оргил, гармоник, лавлах тэмдэглэгээг сонгосон суваг ба мужид харуулна.', 'Relevant peaks, harmonics, and markers are shown for the selected channels and ranges.'],
      action: ['Суваг, таб, тэнхлэгийн мужийг сонгож, нотолгоонд ашиглах цэг ба зурвасыг тэмдэглэнэ.', 'Choose the channels, tab, and axis range, and mark points or bands for evidence.'],
      output: ['Шинжээчийн хяналт, мониторинг эсвэл экспортод ашиглах үр дүн.', 'Results ready for review, monitoring, or export.'],
    }, { branches: [
      step('send-review', ['Нотолгоог хяналтад явуулах', 'Send evidence for review'], {
        input: ['Шинжилгээ, сонгосон тэмдэглэгээ, тайлбар.', 'The analysis, selected evidence, and notes.'],
        check: ['Илгээсэн нотолгоог сонгосон шинжилгээ ба сувагтай холбоно.', 'Submitted evidence is tied to the selected run and channel.'],
        action: ['Хяналтад илгээх үйлдлийг сонгоно.', 'Send the analysis for expert review.'],
        output: ['Шинжээчийн хяналтын кейс.', 'An expert review case.'],
      }, { condition: ['Үр дүнг хянуулах', 'Submit results for review'], flow: 'review' }),
      step('trend', ['PSD-ийн RMS тренд харах', 'View the PSD RMS trend'], {
        input: ['Хадгалсан PSD үр дүн.', 'A saved PSD result.'],
        check: ['Тухайн үр дүнг хэмжсэн цаг, цэг, сувгийн мэдээлэлтэй холбож ашиглана.', 'The result is available with its measurement time, point, and channel.'],
        action: ['Мониторинг хэсэгт тохирох хэмжилтийн бүлгийг нээнэ.', 'Open the matching measurement group in Monitoring.'],
        output: ['RMS-ийн хугацааны цуваанд орсон үр дүн.', 'A result available in the RMS time series.'],
      }, { condition: ['PSD хадгалсан', 'A PSD result has been saved'], flow: 'monitoring' }),
      step('workbook', ['Спектрийн цувааг Excel-ээр авах', 'Download spectrum series in Excel'], {
        input: ['Тухайн шинжилгээнд харагдах эсвэл сонгосон цуваа.', 'The visible or selected series for the run.'],
        check: ['Экспортод идэвхтэй арга, суваг, тэнхлэгийн тохиргоог ашиглана.', 'Export uses the active method, channel scope, and axis settings.'],
        action: ['Экспортын хүрээг сонгож Excel татна.', 'Choose the export scope and download Excel.'],
        output: ['Сонгосон графикийн Excel файл.', 'An Excel workbook for the selected plot.'],
      }, { condition: ['Цуваа татах', 'Download the series'], flow: 'excel' }),
    ] }),
  ],

  review: [
    step('case', ['Хяналтын кейс нээх', 'Open a review case'], {
      input: ['Хяналтад илгээсэн шинжилгээ ба кейсийн жагсаалт.', 'Submitted analyses and the case list.'],
      check: ['Кейст холбогдсон шинжилгээ, суваг, өмнөх шийдвэрийг харуулна.', 'The case shows linked runs, channels, and past decisions.'],
      action: ['Шалгах кейсээ сонгож холбоотой графикийг нээнэ.', 'Choose the case and open its associated plots.'],
      output: ['Хянах шинжилгээ, хэмжилт, суваг.', 'The runs, measurements, and channels for review.'],
    }),
    step('verify', ['Суваг бүрийн нотолгоог нягтлах', 'Review evidence for each channel'], {
      input: ['Оргил, гармоник, зурвас, график, хэмжилтийн нөхцөл.', 'Peaks, harmonics, bands, plots, and measurement conditions.'],
      check: ['Батлахад хамрагдах суваг бүрд нотолгоо сонгосон эсэхийг шалгана.', 'Approval checks that evidence has been selected for every included channel.'],
      action: ['Нотолгооны эх, давтамж, суваг, тайлбарыг тулгаж сонгоно.', 'Verify evidence sources, frequencies, channels, and notes.'],
      output: ['Шийдвэрт холбогдох нотолгооны жагсаалт.', 'The evidence set for the decision.'],
    }),
    step('decision', ['Шинжээчийн шийдвэрийг бүртгэх', 'Record the expert decision'], {
      input: ['Сонгосон нотолгоо, кейсийн төлөв, шинжээчийн тайлбар.', 'Selected evidence, case status, and the reviewer’s explanation.'],
      check: ['Систем шинжээчийн эрх, шийдвэрийн шалтгаан болон өмнөх шийдвэртэй холбоог шалгана.', 'The system checks analyst access, the reason, and the previous decision link.'],
      action: ['Батлах, засварлуулах эсвэл дахин хэмжих шийдвэрийн аль нэгийг сонгож хадгална.', 'Choose Approve, Amend, or Remeasure and record the decision.'],
      output: ['Шийдвэрийн түүх ба тохирох дараагийн алхам.', 'A decision history entry and the appropriate follow-up.'],
    }, { branches: [
      step('approved', ['Дүгнэлт бэлтгэх', 'Prepare a report'], {
        input: ['Баталсан шийдвэр, суваг бүрийн нотолгоо.', 'An approval decision and evidence for every channel.'],
        check: ['Хүчинтэй шийдвэр ба холбогдсон шинжилгээний мэдээллийг тайланд ашиглана.', 'The report uses the current approved decision and linked analyses.'],
        action: ['Дүгнэлтийн нэр, агуулгыг бичиж ноорог хадгална.', 'Enter the title and conclusion and save a draft.'],
        output: ['Тайлангийн анхны хувилбар.', 'The first report version.'],
      }, { condition: ['Баталсан', 'Approved'], flow: 'report' }),
      step('ai-suggestion', ['AI шинжилгээ ажиллуулах', 'Run AI analysis'], {
        input: ['Хүчинтэй батлах шийдвэрт холбогдсон тоон нотолгоо.', 'Numerical evidence linked to the current approval.'],
        check: ['Сонгосон шинжилгээ бүрийн хамрах хүрээ болон LLM холболтын төлөвийг шалгана.', 'The workspace checks the selected analyses and the LLM connection.'],
        action: ['AI шинжилгээ хэсгийг нээж шинжилгээг сонгоно.', 'Open AI analysis and choose the approved analyses.'],
        output: ['Эх нотолгооны холбоостой дүгнэлтийн санал.', 'Suggested findings with links to the evidence.'],
      }, { condition: ['AI тайлбар авах үед', 'When requesting an AI interpretation'], flow: 'ai' }),
      step('amend', ['Шинжилгээг засварлах', 'Amend the analysis'], {
        input: ['Засварлуулах шийдвэр ба шинжээчийн тэмдэглэл.', 'An amend decision and the reviewer’s notes.'],
        check: ['Шийдвэрийн түүхээс засвар шаардсан шалтгаан ба өмнөх нотолгоог харна.', 'The case history identifies the reason and the evidence reviewed.'],
        action: ['Эх шинжилгээг нээж оролт, тохиргоо эсвэл нотолгоог засварлана.', 'Reopen the analysis to correct its settings, inputs, or evidence.'],
        output: ['Дахин хянуулах шинжилгээ ба нотолгоо.', 'Revised analysis and evidence for review.'],
      }, { condition: ['Засвар шаардсан', 'Amendment requested'], flow: 'analysis' }),
      step('remeasure', ['Давтан хэмжилт бүртгэх', 'Record a repeat measurement'], {
        input: ['Дахин хэмжих даалгавар, төхөөрөмж, цэг, зорилтот суваг.', 'Remeasurement task, equipment, point, and target channel.'],
        check: ['Шинэ хэмжилтийг тухайн даалгавар, хэмжилтийн цэгтэй холбоно.', 'The new measurement is tied to the task and point.'],
        action: ['Кейсээс давтан хэмжилтийн оролтыг нээж шинэ эх файл сонгоно.', 'Open the repeat measurement import from the case and choose the new source file.'],
        output: ['Давтан шинжлэх шинэ хэмжилтийн бичлэг.', 'A new measurement record for repeat analysis.'],
      }, { condition: ['Дахин хэмжих шийдвэр гарсан', 'Remeasurement requested'], flow: 'input' }),
    ] }),
  ],

  ai: [
    step('scope', ['Баталсан шинжилгээг сонгох', 'Select approved analyses'], {
      input: ['Хүчинтэй батлах шийдвэр, холбогдох шинжилгээ, сувгийн нотолгоо.', 'Current approvals, linked analyses, and evidence for their channels.'],
      check: ['Нээлттэй спектртэй холбогдсон дан шинжилгээний батлах шийдвэрийг тухайн хуудсанд урьдчилан сонгоно.', 'When opened from a spectrum, a matching single-analysis approval is selected when available.'],
      action: ['Хамруулах батлах шийдвэрүүдээ сонгож, шинжилгээ болон нотолгооны тоог нягтална.', 'Choose the approvals and check the number of analyses and evidence items.'],
      output: ['AI шинжилгээнд хамруулах тодорхой хүрээ.', 'The selected scope for the AI analysis.'],
    }, {nextLabel:['LLM тайлбар','LLM interpretation'],branches:[step('classifier',['Баталсан загвараар үнэлэх','Score with an approved model'],{
      input:['Загварын сангаас баталсан хувилбар, шинэ дохио.','An approved model and a new signal.'],
      check:['Загварын төлөв, эх бичлэг, чиглэл, нэгж, Fs таарч буй эсэхийг шалгана.','Check approval, source independence, axis, unit and rate.'],
      action:['Загвар, шинэ бичлэгээ сонгоно. Энэ үнэлгээнд LLM шаардлагагүй.','Choose a model and a fresh measurement. Scoring works without an LLM.'],
      output:['Урьдчилсан ангилал. Тайланд оруулах нотолгоог шинжээч батална.','Preliminary classification. An analyst approves report evidence.']
    },{condition:['Хэмжилт ангилах','Classify measurements'],flow:'datasets',open:'/ai-analysis',role:'analyst'})]}),
    step('connection', ['LLM холболтыг шалгах', 'Check the LLM connection'], {
      input: ['Тохиргоонд хадгалсан үйлчилгээ үзүүлэгч, загвар, холболт.', 'The provider, model, and connection saved in Settings.'],
      check: ['Сонгосон батлах шийдвэр, LLM холболт бэлэн эсэхийг шалгана.', 'The workspace checks the approval selection and connection readiness.'],
      action: ['Ашиглах үйлчилгээ үзүүлэгч ба загварын нэрийг тулгана.', 'Review the active provider and model.'],
      output: ['Шинжилгээ ажиллуулахад бэлэн холболт.', 'A connection ready for interpretation.'],
    }, { nextLabel: ['Холболт бэлэн', 'Connection ready'], branches: [
      step('connection-needed', ['Тохируулах анхааруулга харуулах', 'Show the connection warning'], {
        input: ['Холболт тохируулаагүй эсвэл түлхүүрээ шинэчлэх шаардлагатай төлөв.', 'An unconfigured connection or a key that needs to be updated.'],
        check: ['AI шинжилгээ хуудсанд холболтын анхааруулга, тохиргооны замыг бичвэрээр харуулна.', 'The AI page shows a warning and the settings path as text.'],
        action: ['Тохиргоо → AI ба LLM хэсэгт холболтоо тохируулж, AI шинжилгээ рүү буцаж орно.', 'Set up the connection under Settings → AI & LLM, then return to AI analysis.'],
        output: ['Сонгосон загварын холболтыг дахин шалгах боломж.', 'The model connection can be checked again.'],
      }, { condition: ['Холболт тохируулаагүй', 'Connection not configured'], returnTo: 'connection' }),
    ] }),
    step('run', ['AI шинжилгээ ажиллуулах', 'Run AI analysis'], {
      input: ['Сонгосон шийдвэрийн оргил, RMS, RPM болон чанарын мэдээлэл.', 'Peaks, RMS, RPM, and quality information from the selected approvals.'],
      check: ['Систем шийдвэр хүчинтэй эсэх, тоон нотолгоо сонгосон шинжилгээнд харьяалагдах эсэхийг тулгана.', 'The workspace checks current approvals and verifies the evidence scope.'],
      action: ['AI шинжилгээ ажиллуулах товчийг дарж, сонгосон тоон нотолгоог идэвхтэй LLM рүү илгээнэ.', 'Choose Run AI analysis to send the selected numerical evidence to the active model.'],
      output: ['Ажиглалт, хязгаарлалт, дараагийн шалгалтын санал.', 'Observations, limitations, and suggested next checks.'],
    }),
    step('inspect', ['Эх нотолгоотой тулгах', 'Review the cited evidence'], {
      input: ['LLM-ийн санал болон ажиглалт бүрийн нотолгооны холбоос.', 'The model’s suggestion and evidence links for each observation.'],
      check: ['Хэрэглэгч хэмжилт болон спектрийг холбоосоор нь нээж тулгана.', 'The reviewer can follow the links to the measurement and spectrum.'],
      action: ['Ажиглалт, хязгаарлалт, дараагийн шалгалтыг нягтална.', 'Review the observations, limitations, and next checks.'],
      output: ['Дүгнэлтэд оруулах эсэхийг шийдэхэд бэлэн санал.', 'A reviewed suggestion ready for a decision.'],
    }),
    step('report', ['Дүгнэлтэд нэмэх', 'Add to conclusion'], {
      input: ['Хэрэглэгчийн нягталсан AI санал ба хамрах хүрээ.', 'The reviewed suggestion and its selected scope.'],
      check: ['Тайлангийн ноорогт холбогдох батлах шийдвэр, загвар, эх нотолгоо харагдана.', 'The report draft carries the associated approvals, model, and evidence.'],
      action: ['Дүгнэлтэд нэмэхийг сонгоод тайлангийн ноорогт нэр өгч, хадгална.', 'Choose Add to conclusion, then name and save the draft.'],
      output: ['Эх нотолгоотой тайлангийн ноорог хувилбар.', 'A draft report version with evidence links.'],
    }, { flow: 'report' }),
  ],

  report: [
    step('source', ['Хянасан шинжилгээ, шийдвэр сонгох', 'Select reviewed runs and decisions'], {
      input: ['Баталсан шинжээчийн шийдвэр ба түүнд холбогдсон шинжилгээнүүд.', 'Approved expert decisions and their linked analyses.'],
      check: ['Тайланд багтах шинжилгээ бүрийн хүчинтэй шийдвэр ба нотолгоог тулгана.', 'The app checks current decision and evidence coverage for the included analyses.'],
      action: ['Тайланд хамруулах шийдвэр, хэмжилтүүдийг сонгоно.', 'Choose the decisions and measurements to include.'],
      output: ['Тайлангийн суурь нотолгоо.', 'The evidence base for the report.'],
    }),
    step('draft', ['Дүгнэлтийн ноорог бэлтгэх', 'Draft the conclusion'], {
      input: ['Хэмжилтийн үр дүн, шинжээчийн шийдвэр, тэмдэглэл.', 'Measurement results, review decisions, and notes.'],
      check: ['Холбогдсон хэмжилт, хадгалсан нотолгоо, шийдвэрийг нэгтгэн харуулна.', 'Linked measurements, evidence, and expert decisions are presented together.'],
      action: ['Тайлангийн нэр, дүгнэлт, ажиглалтаа бичнэ.', 'Enter the title, conclusion, and observations.'],
      output: ['Хувилбар болгон хадгалах ноорог.', 'A draft ready to save as a report version.'],
    }),
    step('standard', ['Стандартын үнэлгээ холбоход бэлтгэх', 'Check standard applicability'], {
      input: ['Стандартын хувилбар, RMS нотолгоо, нэгж ба хэмжилтийн нөхцөл.', 'Standard version, RMS evidence, units, and measurement conditions.'],
      check: ['Төхөөрөмж, суваг, горим, нэгж, давтамжийн зурвас ба калибровкийн нөхцөл тохирохыг шалгана.', 'Applicability checks equipment, channel, operating mode, units, frequency band, and calibration.'],
      action: ['«Суваг бүрээр RMS үнэлэх» төрлийг сонгож, заалт бүрийн нотолгоог нягтална.', 'Select Evaluate RMS for every channel and verify the evidence for each clause.'],
      output: ['Тайланд хавсаргах стандартын үнэлгээний үр дүн.', 'A standard assessment ready to include in the report.'],
    }, { branches: [
      step('scope', ['Стандартын хүрээ, хувилбарыг шалгах', 'Review the standard scope and version'], {
        input: ['Стандартын дугаар, хувилбар, төхөөрөмжийн ангилал.', 'The standard number, edition, and equipment class.'],
        check: ['Стандартын сангаас хэрэглэж болох нөхцөл, эх, шалгуурыг нягтална.', 'The library lists the application conditions, source, and criteria.'],
        action: ['Хамрах нөхцөлийг шалгаж хэрэглэх хувилбараа тогтооно.', 'Confirm the applicability and choose the relevant edition.'],
        output: ['Тайлантай холбох үндэслэлтэй шалгуур.', 'A traceable criterion for the report.'],
      }, { condition: ['Хэрэглэх хүрээ эсвэл шалгуур тодруулах', 'Scope or criterion needs checking'], flow: 'standards' }),
    ] }),
    step('version', ['Хувилбар хадгалж, батлах', 'Save and approve a version'], {
      input: ['Бүрэн ноорог, нотолгоо, шийдвэр ба нэмсэн үнэлгээ.', 'A complete draft, evidence, decisions, and any standard assessment.'],
      check: ['Систем хувилбарын түүхийг хадгалж, батлахад холбогдсон шийдвэрийг шалгана.', 'Version history is retained and the linked approval decision is validated.'],
      action: ['Хувилбарыг хадгалж, шаардлагатай хяналтын дараа батална.', 'Save the version and approve it after the required review.'],
      output: ['Сонгож нээх тайлангийн хувилбар ба баталгааны төлөв.', 'A report version with a visible approval status.'],
    }),
    step('export', ['Тайлан экспортлох', 'Export the report'], {
      input: ['Сонгосон тайлангийн хувилбар, хэл, файлын формат.', 'The selected report version, language, and file format.'],
      check: ['CSV ба Excel хувилбар сонгож болно. PDF-д тайлан батлагдсан төлөв шаардана.', 'CSV and Excel are available. PDF requires an approved report version.'],
      action: ['Формат сонгож экспорт бэлэн болмогц татна.', 'Choose a format and download when the export is ready.'],
      output: ['Хадгалсан хувилбартай таарах тайлангийн файл.', 'A report file matching the saved version.'],
    }, {flow:'excel',open:'/reports'}),
  ],

  equipment: [
    step('equipment', ['Төхөөрөмжийг сонгох', 'Choose the equipment'], {
      input: ['Төхөөрөмжийн код, төрөл, үйлдвэрлэгч, загвар.', 'Equipment code, type, manufacturer, and model.'],
      check: ['Байршил, ангилал, үйлдвэрлэгч, загвараар шүүж, код болон серийн дугаараар хайна.', 'Filter by location, category, manufacturer and model. Search by code or serial number.'],
      action: ['Түүхийг харах төхөөрөмжөө сонгоно.', 'Open the equipment record of interest.'],
      output: ['Сонгосон төхөөрөмжийн хэмжилтийн цэг, сессийн түүх.', 'Measurement points and session history for that equipment.'],
    }, { branches: [
      step('register', ['Төхөөрөмж шинээр бүртгэх', 'Register equipment'], {
        input: ['Байршил, загварын каталог, гар бүртгэл, хуулбар эсвэл Excel, CSV файл.', 'Site, model catalogue, manual entry, a copy or an Excel or CSV file.'],
        check: ['Объект бүрд төхөөрөмжийн код, серийн дугаар, техникийн үзүүлэлт, хэмжилтийн цэгийг шалгана.', 'Check equipment codes within a site, serial numbers, specifications and points.'],
        action: ['Байршлаа оруулаад «Загварын каталог» → «Уурхайн сан»-гаас сонгох эсвэл гараар бүртгэнэ. Үзүүлэлтийг пайзтай тулгаж, зангилаа, эд ангийг хэмжилтийн цэгтэй холбоно.', 'Enter the site, select Model catalogue → Mining or fill in manually. Verify ratings against the nameplate and link assemblies and parts to measurement points.'],
        output: ['Төхөөрөмж, суурилуулсан хувилбар, сонгосон хэмжилтийн цэгүүд.', 'Equipment, installed configuration and selected measurement points.'],
      }, { condition: ['Шинэ төхөөрөмж бүртгэх', 'Register a new asset'], goTo: 'point', role: 'admin' }),
    ] }),
    step('point', ['Цэг, хэмжих чиглэлийг тодорхойлох', 'Identify the point and direction'], {
      input: ['Хэмжилтийн цэгийн код, байрлал, радиал эсвэл аксиал чиглэл.', 'Point code, mounting location, and radial or axial direction.'],
      check: ['Систем сонгосон төхөөрөмжийн цэг, чиглэл, холбоотой мэдрэгчийг харуулна.', 'The app lists points, their direction, and associated sensors.'],
      action: ['Хэмжилт хийх цэгээ сонгоно. Эрхтэй бол шинэ цэг нэмж болно.', 'Select the measurement point. Authorized users can add a new one.'],
      output: ['Оролт, мэдрэгч, сессийг холбох тодорхой цэг.', 'The point for linking sensor, input, and session records.'],
    }),
    step('calibration', ['Мэдрэгч, калибровкийг шалгах', 'Verify sensor and calibration'], {
      input: ['Мэдрэгчийн ID, гэрчилгээ, хүчинтэй хугацаа, нэгж ба хэмжих хүрээ.', 'Sensor ID, certificate, validity dates, units, and measurement range.'],
      check: ['Цэгт бүртгэсэн гэрчилгээ, мэдрэгч ба хэрэглэж болох хэмжих хүрээг харуулна.', 'The point shows registered certificates, sensor details, and applicable ranges.'],
      action: ['Хэрэглэсэн мэдрэгчийн гэрчилгээ ба хугацааг тулгана.', 'Check the certificate and validity dates for the sensor used.'],
      output: ['Хэмжилтийн оролтод холбоход бэлэн калибровкийн лавлагаа.', 'A calibration reference for the measurement input.'],
    }),
    step('history', ['Сессийн түүхээс хэмжилт нээх', 'Open a session from its history'], {
      input: ['Сонгосон цэгийн сесс, хэмжсэн цаг, горим ба ачаалал.', 'Sessions, timestamps, operating modes, and loads for the point.'],
      check: ['Тухайн сесст холбоотой хэмжилтийн жагсаалт руу шилжүүлнэ.', 'The session links to its associated measurement records.'],
      action: ['Сессээ сонгож өмнөх бичлэгүүдийг харна.', 'Select a session to see its measurement records.'],
      output: ['Тухайн төхөөрөмж, цэг, сессийн хэмжилтүүд.', 'Measurements for the selected equipment, point, and session.'],
    }, { branches: [
      step('iot-link', ['IoT мэдрэгч холбох','Connect an IoT sensor'], {
        input:['Төхөөрөмж ба хэмжилтийн цэг.','Equipment and measurement point.'],
        check:['Цэг тухайн төхөөрөмжид хамаарах ёстой.','The point must belong to this equipment.'],
        action:['IoT холболт хэсэгт мэдрэгчээ бүртгэнэ.','Register the sensor in IoT connections.'],
        output:['Багц хүлээн авахад бэлэн холболт.','A connection ready for incoming data.']
      }, {condition:['Мэдрэгчээс авах','From a sensor'],flow:'iot'}),
      step('new-reading', ['Энэ цэгт хэмжилт оруулах', 'Import a measurement at this point'], {
        input: ['Төхөөрөмж, цэг, шаардлагатай бол өмнөх сесс.', 'Equipment, point, and an optional existing session.'],
        check: ['Сонгосон мэдээллийг импортын цонхонд дамжуулна.', 'The import workspace receives the selected equipment and point.'],
        action: ['Цэгийн хэмжилт оруулах товчоор эх файлаа сонгоно.', 'Use the point’s import action and select the source file.'],
        output: ['Цэгтэй урьдчилан холбогдсон шинэ оролт.', 'A new input already associated with the point.'],
      }, { condition: ['Шинэ файл бүртгэх', 'Register a new source file'], flow: 'input', role: 'operator' }),
    ] }),
  ],

  datasets: [
    step('version', ['Өгөгдлийн эхээ сонгох','Choose a source'], {
      input:['Ottawa, CWRU эсвэл файл, IoT-оос хадгалсан хэмжилт.','Ottawa, CWRU or saved file and IoT recordings.'],
      check:['XYZ долгион «Оролт ба Дата» хэсэгт чанарын шалгалт давж, «Хэмжилтүүд» хэсэгт хадгалагдана. Трендийг «Мониторинг» хэсгээс харна.','XYZ waveforms pass quality checks in Inputs & Data and are saved in Measurements. View trend data in Monitoring.'],
      action:['Файлгүй бол «Туршилт» хэсгээс жишиг үнэлгээ эхлүүлнэ. Өөрийн өгөгдөлд «Загвар сургах» хэсгийг сонгоно.','Open Experiments without a file or choose Train models for your own data.'],
      output:['Бэлэн багц эсвэл ажлын орчны хэмжилт.','A ready benchmark or workspace data.']
    }, {branches:[
      step('benchmark',['Бэлэн загваруудыг үнэлэх','Evaluate fixed models'],{
        input:['Ottawa · 12 загвар, CWRU · 3 загвар.','Ottawa · 12 models, CWRU · 3 models.'],
        check:['Жишиг багц, сургасан жин, баталгаажуулалтын хуваалтын хэшийг шалгана.','Verify the pinned inputs, weights and split.'],
        action:['«Сонгосныг ажиллуулах» товчийг дарж үр дүнг харьцуулна.','Run selected models and compare results.'],
        output:['«Туршилтын түүх» дэх жишиг үнэлгээ. Загварын жин өөрчлөгдөхгүй.','Evaluation in experiment history. The weights stay fixed.']
      },{condition:['Файлгүй турших','No file'],goTo:'compare',open:'/research?tab=experiments'}),
      step('source-file',['Шинэ файл оруулах','Import a new file'],{
        input:['Багажийн файл эсвэл нийлүүлэгчээс татсан эх.','Instrument file or provider download.'],
        check:['Суваг, түүвэрлэлтийн давтамж, нэгж, чанарыг шалгана.','Check channels, sampling rate, units and quality.'],
        action:['«Оролт ба Дата» хэсэгт бүртгээд «Хэмжилтүүд» хэсгээс сонгоно.','Save under Inputs & Data, then select the measurements.'],
        output:['Холбогдох эх баримттай долгион.','A waveform linked to its source.']
      },{condition:['Шинэ эх бэлтгэх','Add data'],flow:'input',role:'operator',open:'/import'}),
      step('saved-iot',['Хадгалсан IoT долгион сонгох','Choose saved IoT waveforms'],{
        input:['Чанарын шалгалт давсан XYZ бичлэг.','Stored XYZ recordings that passed intake.'],
        check:['Оролтод бүртгэгдсэн долгионыг «Хэмжилтүүд» сангаас шүүнэ.','Filter stored measurements by IoT source.'],
        action:['Шинэ багц ирээгүй бол мэдрэгчийн холболт, чанарын төлөвийг шалгана.','If missing, check the device and the packet quality.'],
        output:['IoT-оор шүүсэн сургалтын жагсаалт.','IoT-filtered training records.']
      },{condition:['Файл шаардахгүй','No upload needed'],flow:'measurements',role:'operator',open:'/research?tab=training&source=iot'}),
      step('sensor-link',['Мэдрэгч холбох','Connect a sensor'],{
        input:['Төхөөрөмж, хэмжих цэг.','Equipment and point.'],
        check:['XYZ долгион ирж буй эсэхийг шалгана.','Check for raw XYZ packets.'],
        action:['Мэдрэгчийг бүртгэж, хүлээн авсан багцыг нягтална.','Register the sensor and inspect received packets.'],
        output:['Оролт → Чанарын шалгалт → Хэмжилтүүд.','Input → Quality → Measurements.']
      },{condition:['Шинэ IoT эх','New IoT source'],flow:'iot',open:'/iot'}),
    ] }),
    step('labels',['Суваг ба төлөвийг тэмдэглэх','Label measurements'],{
      input:['Файл, өмнөх хэмжилт эсвэл IoT-оос хадгалсан чичиргээний долгион.','Saved vibration signals from instruments or IoT.'],
      check:['Чиглэл, нэгж, давтамж тохирч буй эсэх, жигд түүвэрлэлт, давхардлыг шалгана.','Check axes, units, sampling rates, uniformity and duplicates.'],
      action:['Суваг, төлөв, нотолгоогоо оруулна. Үйл явдлын дугааргүй бол нэг туршилтын багцуудыг хамтад нь сонгож бүлгээ батална.','Select a channel, condition and evidence. If there is no event ID, select captures from the same trial and confirm their group together.'],
      output:['Төлөв тус бүрд хоёроос доошгүй бие даасан бүлэг бүхий багц.','At least two independent groups for each condition.']
    }, {role:'operator',flow:'measurements'}),
    step('train',['Загваруудыг сургах','Train models'],{
      input:['Шошго, нотолгоотой хэмжилтүүд эсвэл тусдаа нийлэг жишээ.','Labelled measurements or the separate simulated example.'],
      check:['Бүлгүүдийг сургалт, шалгалтад тусгаарлаж 16 үзүүлэлт тооцно.','Hold out independent groups and extract 16 features.'],
      action:['Macro F1 босгоо сонгоод «3 загвар сургах» товчийг дарна.','Set the Macro F1 target and train three models.'],
      output:['Random Forest, k-NN, Nearest Centroid загварын шинэ хувилбар.','A version of Random Forest, k-NN and Nearest Centroid.']
    }),
    step('compare',['Үр дүнг харьцуулах','Compare results'],{
      input:['Ижил шалгалтын өгөгдөлд тооцсон үр дүн.','Scores on the same validation set.'],
      check:['Зөв ангилсан хувь, Macro F1, Recall, ангиллын матрицыг харуулна.','View accuracy, Macro F1, recall and confusion matrices.'],
      action:['Андуурсан төлөв, шалгалтын бичлэгийн тоо, шошгын нотолгоог шалгана.','Inspect mistakes, validation size and evidence.'],
      output:['Жишиг туршилтын дүн эсвэл шинжээчээр хянуулах өөрийн загвар.','Benchmark results or a workspace model for review.']
    },{branches:[step('improve',['Өгөгдөл нягтлах','Revise the data'],{
      input:['Танигдаагүй төлөв, андуурсан бичлэг.','Missed conditions and misclassified records.'],
      check:['Босго болон төлөв бүрийн илрүүлэлтийг шалгана.','Check the target and per-class recall.'],
      action:['Шошгоо нягталж, нэмэлт хэмжилт оруулаад шинэ хувилбараар сургана.','Verify labels, add data, then train another version.'],
      output:['Өмнөх үр дүнгээ хадгалсан шинэ туршилт.','A new version that preserves previous results.']
    },{condition:['Шалгуур хангаагүй','Criteria missed'],returnTo:'labels'})]}),
    step('registry',['Шинжээчийн шийдвэр','Analyst approval'],{
      input:['Бодит өгөгдлөөр сургасан загвар, шалгалтын үр дүн.','A field-trained model and its validation results.'],
      check:['Сургалтын өмнө сонгосон босгыг хангаж, бүх төлөвийг илрүүлсэн эсэхийг шалгана.','The target must be met with positive recall for every class.'],
      action:['«Загварын сан» хэсэгт шийдвэрээ үндэслэлтэй нь бүртгэнэ.','Record a decision with reasons in the model registry.'],
      output:['Баталсан загвараар шинэ бичлэгт урьдчилсан үнэлгээ хийх боломжтой.','Approved versions can classify new recordings for review.']
    },{flow:'ai',open:'/research?tab=models',branches:[step('live',['IoT долгионы үнэлгээ','IoT waveform scoring'],{
      input:['Шинээр хадгалсан тохирох XYZ долгион.','A compatible new XYZ capture.'],
      check:['Сургалт, шалгалтын эх бичлэгүүдийг хасна.','Exclude training and validation recordings.'],
      action:['Мониторинг дотроос загвараа сонгож, шинэ долгионыг дагаж үнэлэхийг асаана.','Select the approved model in Monitoring and enable live scoring.'],
      output:['Нээлттэй хуудсанд сүүлийн тохирох дохионы төлөв, оноо гарна.','The open page displays the latest matching capture and scores.']
    },{condition:['Шинэ мэдрэгчийн өгөгдөл','New sensor data'],flow:'monitoring',open:'/monitoring'})]}),
  ],

  catalogue: [
    step('model', ['Брэнд, загварыг хайж сонгох', 'Find the bearing brand and model'], {
      input: ['Холхивчны үйлдвэрлэгч, загварын бүрэн дугаар.', 'The manufacturer and full bearing model number.'],
      check: ['Каталог тохирох загварын индекс, эх сурвалж ба үзүүлэлтийг харуулна.', 'The catalogue shows matching models, sources, and specifications.'],
      action: ['Брэнд ба яг загвараа сонгож эх мэдээллийг тулгана.', 'Select the exact brand and model and verify its source details.'],
      output: ['Хурд, цагирагаар лавлах загвар.', 'A model ready for speed and ring lookup.'],
    }),
    step('conditions', ['RPM ба цагирагийг сонгох', 'Choose RPM and ring'], {
      input: ['Хэмжсэн эсвэл ашиглах RPM ба дотор/гадна цагирагийн сонголт.', 'Measured or selected RPM and the inner or outer ring.'],
      check: ['Оруулсан хурд эерэг, үйлдвэрлэгчийн хязгаар дотор байгаа эсэхийг шалгана.', 'The catalogue checks for a positive speed within the manufacturer limit.'],
      action: ['Лавлагаанд хэрэглэх RPM, цагирагийг тодорхойлно.', 'Enter the reference speed and select the ring.'],
      output: ['Яг тохирох каталогийн мөр хайх нөхцөл.', 'The lookup conditions for an exact catalogue row.'],
    }),
    step('match', ['Тохирох каталогийн мөр байна уу?', 'Does the catalogue contain a matching row?'], {
      input: ['Тухайн загварын RPM мөрүүд, цагираг, лавлах давтамжууд.', 'The model’s RPM rows, ring, and reference frequencies.'],
      check: ['Хурд ба цагирагт яг тохирох лавлагаа байгаа эсэхийг шалгана.', 'The catalogue checks for an exact speed and ring reference.'],
      action: ['Тохирсон мөрийн хурд, цагираг, эх сурвалжийг тулгана.', 'Verify the speed, ring, and source in the matched row.'],
      output: ['Ашиглахад бэлэн лавлагаа эсвэл тохирох мөрийн мэдэгдэл.', 'A usable reference or an explanation of the lookup issue.'],
    }, { nextLabel: ['Лавлагаа тохирсон', 'Reference found'], branches: [
      step('adjust-reference', ['RPM, цагираг эсвэл загвараа нягтлах', 'Verify the speed, ring, or model'], {
        input: ['Хязгаараас давсан хурд, тохирохгүй загвар эсвэл RPM мөр дутуу нөхцөл.', 'A speed outside the limit, a mismatched model, or a missing RPM row.'],
        check: ['Тохирох мөр олдоогүй шалтгааныг харуулна.', 'The catalogue identifies the reason the lookup could not return a reference.'],
        action: ['Хэмжсэн RPM ба холхивчны мэдээллийг нягталж сонголт руу буцна.', 'Verify the measured speed and bearing information, then return to the selection.'],
        output: ['Дахин шалгах зөв сонголт.', 'A corrected lookup request.'],
      }, { condition: ['Хязгаар давсан эсвэл тохирох мөр олдоогүй', 'Outside the limit or no matching row'], returnTo: 'conditions' }),
    ] }),
    step('markers', ['Гэмтлийн лавлах давтамжийг ашиглах', 'Use bearing reference frequencies'], {
      input: ['Тохирсон загварын FTF, BSF, BPFO, BPFI давтамж.', 'FTF, BSF, BPFO, and BPFI for the matched model.'],
      check: ['Лавлагааны давтамжийг сонгосон загвар, хурд, цагирагтай холбож харуулна.', 'Reference frequencies are presented with their model, speed, and ring.'],
      action: ['Лавлагааг шинжилгээнд нээж тухайн сувгийн оргилуудтай тулгана.', 'Open the reference in Analysis and compare it with the channel peaks.'],
      output: ['Спектрийн графикт харьцуулах лавлах тэмдэглэгээ.', 'Reference markers for spectrum comparison.'],
    }, { flow: 'analysis' }),
  ],

  standards: [
    step('search', ['Стандарт ба хувилбарыг олох', 'Find the standard and edition'], {
      input: ['Стандартын дугаар, нэр, байгууллага, хувилбар.', 'The standard number, title, publisher, and edition.'],
      check: ['Сан тохирох бүртгэлүүд болон тэдгээрийн төлөвийг харуулна.', 'The library shows matching entries and their status.'],
      action: ['Хайлт, төлвийн шүүлтээр хэрэглэх хувилбараа олно.', 'Use search and status filters to find the applicable edition.'],
      output: ['Эх сурвалж, хэрэглэх хүрээг нягтлах стандартын бүртгэл.', 'A standard entry ready for source and scope review.'],
    }, { branches: [
      step('register-standard', ['Шинэ стандарт бүртгэх', 'Register a new standard'], {
        input: ['Дугаар, хувилбар, эх сурвалж, хамрах хүрээ, зөвшөөрсөн хавсралт.', 'Number, edition, source, application scope, and authorized attachment.'],
        check: ['Бүртгэлийн талбарууд болон тоон RMS үнэлгээний хүрээг шалгана.', 'The app checks the entry fields and any declared numerical RMS scope.'],
        action: ['Нооргоо хадгалж, өөр шинжээчид илгээнэ. Тэр зөвшөөрсний дараа идэвхжүүлнэ.', 'Save a draft, assign a different reviewer and activate after approval.'],
        output: ['Санд хадгалсан стандартын хувилбар.', 'A saved standard edition in the library.'],
      }, { condition: ['Шинэ хувилбар бүртгэх', 'Register a new edition'], goTo: 'source', role: 'admin' }),
    ] }),
    step('source', ['Эх сурвалж ба хэрэглэх хүрээг нягтлах', 'Verify the source and application scope'], {
      input: ['Стандартын эх холбоос, бүртгэлийн тайлбар, боломжтой хавсралт.', 'Source link, reference notes, and any available attachment.'],
      check: ['Хувилбар, хамрах төхөөрөмж, хэрэглэх нөхцөл ба бүртгэлийн төлөвийг харуулна.', 'The library shows edition, equipment scope, use conditions, and status.'],
      action: ['Эхийг нээж шаардлагатай хэсэг, хэрэглэх хүрээг нягтална.', 'Open the source to check the relevant clauses and scope.'],
      output: ['Хэмжилттэй тулгах стандартын лавлагаа.', 'A reference to compare with the measurement conditions.'],
    }),
    step('criterion', ['Хэмжигдэхүүн, нэгж ба шалгуур тулгах', 'Compare quantity, units, and criteria'], {
      input: ['Стандартын шалгуур, RMS хэмжигдэхүүн, хэмжилтийн нөхцөл.', 'The standard criterion, RMS quantity, and measurement conditions.'],
      check: ['Төхөөрөмж, цэг, чиглэл, горим, RPM, ачаалал, калибровк, нэгж, зурвасыг шалгана.', 'Checks asset, point, axis, mode, RPM, load, calibration, units and frequency band.'],
      action: ['Спектрийн шинжилгээнд PSD зурвасаа шалгана. Тайлангийн RMS үнэлгээнд суваг бүрийн дүнг нягтална.', 'Check the PSD band in Spectrum analysis. Review every channel in the report’s RMS assessment.'],
      output: ['Хэрэглэх хүрээ нь тогтоогдсон тайлангийн үнэлгээний оролт.', 'A report assessment input with confirmed applicability.'],
    }, { flow: 'report' }),
  ],

  overview: [
    step('read', ['Ажлын орчны төлөвийг унших', 'Read workspace status'], {
      input: ['Хадгалсан хэмжилт, тооцооллын ажлууд, хяналтын кейсүүд.', 'Saved measurements, processing jobs, and review cases.'],
      check: ['Нийт хэмжилт, идэвхтэй ажил, хяналт хүлээж буй кейсийн мэдээллийг нэгтгэнэ.', 'The dashboard summarizes measurements, active jobs, and pending reviews.'],
      action: ['Сүүлийн хэмжилт болон ажлын явцыг хэрэгцээгээр харна.', 'Review recent measurements and current processing activity.'],
      output: ['Хандах шаардлагатай бичлэг эсвэл ажлын төлөв.', 'The record or job that needs attention.'],
    }),
    step('choose', ['Дэлгэрэнгүй нээх хэсгээ сонгох', 'Choose what to open'], {
      input: ['Тоймын картууд, сүүлийн хэмжилт, тооцооллын ажлын жагсаалт.', 'Overview cards, recent measurements, and processing jobs.'],
      check: ['Сонгосон карт эсвэл мөрийг холбогдох хэсэгтэй холбоно.', 'Cards and rows link to the appropriate record or workspace.'],
      action: ['Харах шаардлагатай карт, мөр эсвэл жишиг эхлэлийг дарна.', 'Choose a card, row, or the reference-data option.'],
      output: ['Тухайн ажлыг дэлгэрүүлэн харах ажлын хэсэг.', 'The workspace for the selected item.'],
    }, { branches: [
      step('recent-record', ['Сүүлийн хэмжилтийг нээх', 'Open a recent measurement'], {
        input: ['Тоймд жагсаасан хэмжилт.', 'A measurement listed on the dashboard.'],
        check: ['Сонгосон хэмжилтийн бүртгэлтэй холбоно.', 'The selected item links to its measurement record.'],
        action: ['Мөр эсвэл Хэмжилтийн сан картыг сонгоно.', 'Select the record or the Measurement library card.'],
        output: ['Хэмжилтийн дэлгэрэнгүй эсвэл жагсаалт.', 'The record detail or measurement library.'],
      }, { condition: ['Хэмжилт харах', 'Inspect a measurement'], flow: 'measurements' }),
      step('analysis-job', ['Тооцооллын ажлыг нээх', 'Open a processing job'], {
        input: ['Идэвхтэй ажил эсвэл тооцооллын үр дүн.', 'An active processing job or completed result.'],
        check: ['Тооцооллын мөрөөс ажлын төлөв, үүссэн үр дүнг нээж болно.', 'The job row provides access to its status and any result.'],
        action: ['Ажлын мөр эсвэл шинжилгээний картыг сонгоно.', 'Select the job or the Analysis workspace card.'],
        output: ['Шинжилгээний явц эсвэл хадгалсан үр дүн.', 'The analysis status or saved result.'],
      }, { condition: ['Шинжилгээний төлөв харах', 'Check analysis status'], flow: 'analysis' }),
      step('review-case', ['Хяналт хүлээж буй кейсүүдийг харах', 'View cases awaiting review'], {
        input: ['Хяналт хүлээж буй кейсийн тоо, төлөв.', 'The count and status of pending cases.'],
        check: ['Шинжээчийн кейсүүдийн жагсаалт руу холбоно.', 'The card links to the expert review queue.'],
        action: ['Хяналт хүлээж буй картыг нээнэ.', 'Open Awaiting review.'],
        output: ['Хянах шаардлагатай кейсүүдийн жагсаалт.', 'A list of cases ready for review.'],
      }, { condition: ['Кейсийн төлөв харах', 'Check case status'], flow: 'review' }),
      step('reference-csv', ['Жишиг CSV-ээр эхлэх', 'Start with the reference CSV'], {
        input: ['Платформын жишиг хэмжилтийн CSV.', 'The workspace’s reference measurement CSV.'],
        check: ['Жишиг файлыг импортын урьдчилсан харагдацад бэлтгэнэ.', 'The reference CSV is prepared in the import preview.'],
        action: ['Жишиг CSV-ээр турших үйлдлийг сонгоно.', 'Choose Try the reference CSV.'],
        output: ['Чанарын шалгалтаар оруулах жишиг оролт.', 'A reference input ready for validation.'],
      }, { condition: ['Жишиг өгөгдлөөр турших', 'Try the reference data'], flow: 'input', role: 'operator' }),
    ] }),
  ],

  monitoring: [
    step('iot-history',['Мэдрэгчийн түүх','Sensor history'],{
      input:['Холбосон мэдрэгчийн хэмжилт.','Readings from a registered sensor.'],
      check:['Хэмжсэн ба хүлээн авсан цаг, чанар, эх сурвалжийг шалгана.','Check measurement and receipt times, quality and origin.'],
      action:['IoT хэсгээс мэдрэгч, үзүүлэлтээ сонгоно.','Choose a sensor and a metric in IoT.'],
      output:['Мэдрэгчийн RMS, температур, дохиоллын түүх.','Sensor RMS, temperature and alarm history.']
    }, {flow:'iot',branches:[step('follow-model',['Шинэ XYZ долгион үнэлэх','Score new XYZ recordings'],{
      input:['Баталсан загвар, шинэ IoT хэмжилт.','Approved model and new IoT data.'],
      check:['Сургалт, шалгалтын бичлэгийг хасна.','Exclude training and validation signals.'],
      action:['Загвараа сонгоод шинэ долгионыг дагахыг асаана. Хуудсаа нээлттэй байлгана.','Choose a model, enable follow and keep this page open.'],
      output:['Хамгийн сүүлийн тохирох бичлэгийн үнэлгээ.','Score for the latest compatible recording.']
    },{condition:['Баталсан загвартай','Approved model available'],flow:'datasets',open:'/monitoring'})]}),

    step('load', ['Хадгалсан PSD үр дүнг унших', 'Load saved PSD results'], {
      input: ['Welch PSD эсвэл импортолсон PSD бүхий хадгалсан шинжилгээ.', 'Saved analyses with Welch PSD or imported PSD.'],
      check: ['Систем RMS утга ба хэмжилтийн цагийг тухайн шинжилгээнээс уншина.', 'The service reads RMS values and measurement times from those analyses.'],
      action: ['Тренд гаргах цэгт PSD шинжилгээ хадгалсан эсэхийг шалгана.', 'Check that the selected point has a saved PSD analysis.'],
      output: ['Трендэд оруулах хугацаатай RMS цэгүүд.', 'Timestamped RMS values for the trend.'],
    }, { nextLabel: ['Трендийн бичлэгтэй', 'Trend data available'], branches: [
      step('missing-psd', ['Шинжилгээнд PSD бэлтгэх', 'Prepare PSD in Analysis'], {
        input: ['Сонгосон цэгт хараахан PSD үр дүн хадгалагдаагүй хэмжилт.', 'A measurement point without a saved PSD result.'],
        check: ['Хадгалсан PSD шинжилгээ гарсны дараа трендэд цэг нэмэгдэнэ.', 'A trend point becomes available after an applicable PSD run is saved.'],
        action: ['Шинжилгээнд тохирох хэмжилт сонгож PSD үр дүн хадгална.', 'Choose a compatible measurement in Analysis and save a PSD result.'],
        output: ['Трендэд ашиглах PSD-ийн RMS.', 'PSD-based RMS available for the trend.'],
      }, { condition: ['Хадгалсан PSD бичлэг олдоогүй', 'No saved PSD result'], flow: 'analysis' }),
    ] }),
    step('group', ['Харьцуулах нөхцөл, бүлгээ сонгох', 'Choose comparable measurements'], {
      input: ['Төхөөрөмж, цэг, суваг, нэгж, профайл, горим, ачаалал.', 'Equipment, point, channel, units, profile, operating mode, and load.'],
      check: ['Ижил бүлэгт харьяалагдах цэгүүдийг нөхцөлөөр нь үзүүлнэ.', 'The workspace groups trend points by their comparable measurement context.'],
      action: ['Тухайн суваг ба нөхцөлд таарах бүлгийг сонгоно.', 'Select the group for the desired channel and conditions.'],
      output: ['Нэг хүрээнд харьцуулах хугацааны цуваа.', 'A time series for a consistent measurement group.'],
    }),
    step('trend', ['RMS-ийн хугацааны трендийг унших', 'Read the RMS time trend'], {
      input: ['Сонгосон бүлгийн RMS, хэмжилтийн цаг, сесс.', 'RMS, timestamps, and sessions for the selected group.'],
      check: ['График RMS-ийг хэмжсэн цагийн дарааллаар харуулж, хүснэгтэд эх шинжилгээний холбоос гаргана.', 'The chart plots RMS by measurement time and the table links to the source run.'],
      action: ['Өөрчлөлт гарсан цэгийн цаг, RMS, сессийг харж эх шинжилгээг нээнэ.', 'Inspect the time, RMS, and session of a trend point and open its source run.'],
      output: ['Дэлгэрүүлэн нягтлах тодорхой хэмжилт ба шинжилгээ.', 'The exact measurement and analysis for follow-up.'],
    }, { flow: 'analysis' }),
  ],

  excel: [
    step('run', ['Дууссан шинжилгээ нээх', 'Open a completed analysis'], {
      input: ['Хадгалсан шинжилгээ ба түүний тооцоолсон цуваа.', 'A completed analysis and its computed series.'],
      check: ['Тухайн шинжилгээний экспортлох боломжтой үр дүнг ашиглана.', 'Export uses the computed result for the selected run.'],
      action: ['Excel-д авах шинжилгээний графикаа нээнэ.', 'Open the analysis plot to export.'],
      output: ['Экспортын тохиргоо хийх графикийн үр дүн.', 'A chart result ready for export selection.'],
    }, { open:'/analysis', branches: [
      step('from-measurements', ['Хэмжилтээс Excel гаргах','Export from Measurements'], {
        input:['Нэгээс зургаан хэмжилт.','One to six measurements.'],
        check:['MATLAB 5 с FFT-д 22 050 Гц давтамжтай, дор хаяж 110 250 жигд дээжтэй бүтэн бичлэг шаардлагатай.','MATLAB 5 s FFT requires a full uniform record with at least 110,250 samples at 22,050 Hz.'],
        action:['Хэмжилтүүдээ сонгоод Excel эсвэл MATLAB Excel товчийг дарна.','Select measurements and choose Excel or MATLAB Excel.'],
        output:['Спектр ба эхийн мэдээлэл. MATLAB горимд VibrationLevel хуудасны C2-т R, C3-т файлын нэр, C4-өөс 0.2 Гц-ээр эхэлсэн спектр орно.','Spectrum and metadata. In MATLAB mode VibrationLevel contains R in C2, the filename in C3 and the spectrum from 0.2 Hz in C4.']
      },{condition:['Хэмжилт хөрвүүлэх','Convert measurements'],flow:'measurements',open:'/measurements'}),
      step('from-report', ['Тайлангийн Excel татах','Download a report workbook'], {
        input:['Хадгалсан тайлангийн хувилбар.','Saved report version.'],
        check:['Сонгосон хувилбарын дүгнэлт, цувааг ашиглана.','Use the selected version and its recorded series.'],
        action:['«Тайлан ба стандарт» хэсэгт тайлангаа нээж XLSX дарна.','Open Reports & standards, select the report and choose XLSX.'],
        output:['Сонгосон тайлангийн Excel файл.','Workbook for the selected report.']
      },{condition:['Тайлан татах','Export a report'],flow:'report',open:'/reports'}),
      step('prepare-run', ['Эхлээд шинжилгээ дуусгах', 'Complete an analysis first'], {
        input: ['Одоогоор тооцоолсон цуваагүй хэмжилт.', 'A measurement with no completed series yet.'],
        check: ['Сонгосон арга, цувааны тооцоолол бэлэн бол экспорт гарна.', 'Export becomes available once the requested series have been computed.'],
        action: ['Шинжилгээ хэсэгт хэмжилт, суваг сонгож тооцоолно.', 'Select measurements and channels in Analysis and run the calculation.'],
        output: ['Экспортод ашиглах хадгалсан шинжилгээ.', 'A completed analysis ready for export.'],
      }, { condition: ['Дууссан шинжилгээ байхгүй', 'No completed result yet'], flow: 'analysis' }),
    ] }),
    step('series', ['Үзүүлэлт ба цувааны хүрээг сонгох', 'Choose the method and series scope'], {
      input: ['Идэвхтэй FFT, PSD эсвэл долгионы таб ба сонгосон сувгууд.', 'The active FFT, PSD, or waveform tab and selected channels.'],
      check: ['Харагдаж буй эсвэл нийт сонгосон цуваанаас хамруулах сувгуудыг тоолно.', 'The app counts channels for either the visible or all selected series scope.'],
      action: ['Аргын таб, харагдах эсвэл сонгосон цувааны хүрээг заана.', 'Choose the method tab and select the visible or selected series scope.'],
      output: ['Excel-д хамруулах арга, сувгийн жагсаалт.', 'The method and list of channels to export.'],
    }),
    step('axes', ['Нэгж ба тэнхлэгийн мужийг шалгах', 'Verify units and axis ranges'], {
      input: ['Сувгийн нэгж, графикийн X/Y муж ба сонгосон масштаб.', 'Channel units, X and Y ranges, and scale.'],
      check: ['Систем идэвхтэй нэгж болон экспортын сонголтыг шалгаж, байгаа тэнхлэгийн тохиргоог дамжуулна.', 'Export checks active units and selection and carries over available axis settings.'],
      action: ['График ба экспортын сувгийн тоо, тэнхлэгийн мужийг тулгана.', 'Verify the chart, channel count, and ranges before exporting.'],
      output: ['Тухайн графикт таарах экспортын хүсэлт.', 'An export request matching the selected plot.'],
    }),
    step('download', ['Excel файл бэлтгэж татах', 'Generate and download Excel'], {
      input: ['Шинжилгээний үр дүн, арга, сувгийн хүрээ, тэнхлэгийн тохиргоо.', 'Analysis result, method, channel scope, and axis settings.'],
      check: ['Систем сонгосон цувааг Excel хэлбэрээр бэлтгэнэ.', 'The system prepares the selected series as an Excel workbook.'],
      action: ['Excel экспортлох товчийг дараад бэлэн файлаа татна.', 'Choose Export Excel and download the workbook.'],
      output: ['Сонгосон шинжилгээний цуваа, график бүхий XLSX файл.', 'An XLSX workbook containing the selected analysis series and chart.'],
    }),
  ],

  admin: [
    step('audit', ['Аудитын мэдээллийг харах', 'Review the audit log'], {
      input: ['Системийн хувилбар, бүртгэлийн үйлдэл, цаг, объектын ID.', 'System version, audit actions, times, and object IDs.'],
      check: ['Админ эрхтэй хэрэглэгчид сангийн төлөв, сүүлийн бүртгэлийг харуулна.', 'Authorized administrators see storage status and recent audit entries.'],
      action: ['Шалгах үйлдлийн цаг болон холбогдох хэмжилтийн бүртгэлийг нээнэ.', 'Inspect the action time and open the linked measurement when available.'],
      output: ['Үйлдлийн эх мэдээлэл, холбогдох бүртгэл.', 'The action record and its linked object.'],
    }),
    step('operation', ['Сангийн үйлдэл сонгох', 'Choose a storage operation'], {
      input: ['Браузерын сан, нөөц файл, түр өгөгдөл эсвэл хуучин бүртгэл.', 'Browser storage, a backup, temporary data, or previous records.'],
      check: ['Нөөц, сэргээх, түр хадгалалт, шилжүүлэлтийн боломжит үйлдлүүдийг харуулна.', 'The admin view offers backup, restore, temporary storage, and migration workflows.'],
      action: ['Хийх ажлаа сонгоно. Сэргээх бол нөөцөө сонгож шалгуулна.', 'Choose an operation. To restore, select and verify a backup.'],
      output: ['Сонгосон нөөц, сэргээх эсвэл үйлчилгээний урсгал.', 'The selected backup, recovery, or maintenance path.'],
    }, { nextLabel: ['Нөөцөөс сэргээх', 'Restore from a backup'], branches: [
      step('backup', ['Нөөц файл татах', 'Download a backup'], {
        input: ['Браузерын сан дахь эх файл, хэмжилт, шинжилгээ, загвар, шийдвэр, тайлан, лавлах ба аудит. Сервер дээрх IoT түүхийг тусад нь хадгална.', 'Local originals, measurements, analyses, models, decisions, reports, references and audit. Server-side IoT history is separate.'],
        check: ['Систем сэргээхэд хэрэглэх нөөцийн багцыг үүсгэнэ.', 'The app produces a backup bundle for recovery.'],
        action: ['Нөөц татах үйлдлээр багцыг хадгална.', 'Choose the backup download and save the bundle.'],
        output: ['Дараа шалгаж сэргээх боломжтой нөөц файл.', 'A backup file that can be verified and restored.'],
      }, { condition: ['Одоогийн санг нөөцлөх', 'Back up the current store'] }),
      step('temporary', ['Түр хадгалалт шалгах', 'Inspect temporary storage'], {
        input: ['Браузерын түр хадгалсан файлууд.', 'Files in temporary browser storage.'],
        check: ['Систем хугацаа дууссан түр өгөгдөл, түүний хэмжээг шалгаж мэдээлнэ.', 'The workspace identifies expired temporary data and reports its size.'],
        action: ['Шалгалтын жагсаалтыг нягтлаад шаардлагатай үед цэвэрлэх үйлдлийг сонгоно.', 'Review the scan and choose cleanup when needed.'],
        output: ['Чөлөөлсөн эсвэл цэвэрлэх боломжтой зайны мэдээлэл.', 'Storage marked for cleanup or space reclaimed.'],
      }, { condition: ['Түр хадгалалтын зай шалгах', 'Check temporary storage'] }),
      step('migration', ['Хуучин бүртгэл шилжүүлэх', 'Migrate previous records'], {
        input: ['Шилжүүлэлтийн зураглал, эх файлууд, зорилтот хэмжилтийн цэг.', 'Migration manifest, source files, and destination measurement point.'],
        check: ['Хэш, давхардал, зорилтот цэг, хадгалалтын зайг шалгаж төлөвийг харуулна.', 'The inspection checks hashes, duplicates, destination points, and storage.'],
        action: ['Шалгалтын үр дүнг нягталж, бэлэн бүртгэлийн шилжүүлэлтийг хэрэгжүүлнэ.', 'Review the inspection and apply migration for eligible records.'],
        output: ['Шилжсэн бичлэгүүд ба бүртгэл тус бүрийн төлөв.', 'Imported records and the status for each item.'],
      }, { condition: ['Өмнөх орчноос бүртгэл шилжүүлэх', 'Move records from a previous workspace'] }),
    ] }),
    step('verify', ['Нөөцийн хэш ба холбоос шалгах', 'Verify backup hashes and links'], {
      input: ['Сэргээхээр сонгосон нөөц файл.', 'The backup file selected for recovery.'],
      check: ['Багцын бүрэн байдал, файл ба холбоосын бүртгэл, хэшийг шалгана.', 'Verification checks bundle integrity, file hashes, and record links.'],
      action: ['Нөөцийг шалгах товчийг ашиглаж, тайлбар ба үр дүнг нягтална.', 'Use Verify backup and review the status and any issues.'],
      output: ['Сэргээхэд ашиглаж болох нөөц эсвэл засах шаардлагатай шалтгаан.', 'A usable backup or a reported issue to resolve.'],
    }, { nextLabel: ['Нөөц шалгалт давсан', 'Backup verified'], branches: [
      step('invalid', ['Нөөц файлаа дахин сонгох', 'Select another backup'], {
        input: ['Хэш, бүтэц эсвэл холбоосын алдаатай нөөц.', 'A backup with a hash, structure, or link issue.'],
        check: ['Систем сэргээхээс өмнө зөрчлийн шалтгааныг харуулна.', 'The workspace reports the issue before recovery.'],
        action: ['Шаардлага хангасан файл сонгож нөөцийн шалгалтыг давтана.', 'Select a valid backup and repeat verification.'],
        output: ['Дахин шалгасан нөөцийн шинэ дүн.', 'A new verification result.'],
      }, { condition: ['Нөөцийн шалгалт амжилтгүй', 'Backup verification failed'], returnTo: 'verify' }),
    ] }),
    step('restore', ['Сэргээж, үр дүнг аудитад харах', 'Restore and review the result'], {
      input: ['Шалгалт давсан нөөц ба одоо байгаа сангийн бүртгэлүүд.', 'A verified backup and the current stored records.'],
      check: ['Систем сэргээх өгөгдөл, холбоос болон өмнөх бүртгэлтэй нийцлийг шалгана.', 'Recovery checks entries, links, and compatibility with existing records.'],
      action: ['Сэргээх үйлдлийг ажиллуулаад сэргэсэн бичлэг, сангийн төлөвийг нягтална.', 'Run recovery and review the restored records and storage status.'],
      output: ['Сэргээгдсэн бүртгэлүүд, үр дүн болон аудит.', 'Restored records, recovery result, and audit information.'],
    }),
  ],
};
