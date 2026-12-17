// Product workflow details remain shared. These prompts tell presenters what to try locally.
export const prompts={
  equipment:['Хөтлүүрийн хөдөлгүүрийн DE-01 цэгийг олж, XYZ мэдрэгчийг нээнэ үү.','Find DE-01 on the drive motor and follow the XYZ sensor.'],
  iot:['«Өгөгдөл сонгох» товчоор виртуал дохиогоо нээж X, Y, Z сувгийг шинжлээрэй.','Choose Select data to analyze X, Y and Z from the virtual sensor.'],
  input:['Виртуал IoT эсвэл жишиг CSV-ээс сонгоно уу.','Choose the virtual gateway or a sample CSV.'],
  quality:['«Нөхцөл» цэснээс мэдрэгчийн доголдол сонгож Z сувгийн шалгалтыг үзээрэй.','Select Sensor fault in Scenario to see the failed Z channel check.'],
  measurements:['Нэг бичлэгийг FFT дээр нээгээд, ижил хэмжилтийг хяналтын хэсэгт шалгана уу.','Open an FFT and review the same recorded measurement.'],
  analysis:['Гадна цагирагийн доголдол сонгоод X сувгийг хэвийн үетэй давхар харьцуулаарай.','Choose Outer ring and compare X against its healthy baseline.'],
  catalogue:['Лавлах загварыг сольж, спектрийн оргилууд өөрчлөгдөхгүйг шалгана уу.','Switch reference bearings and verify that the measured peaks stay put.'],
  standards:['Зөвхөн сургалтын V-SIM-01 босгыг өөрчилж дараагийн хэмжилтийг харьцуулна уу.','Adjust the fictional V-SIM-01 limits and compare the next capture.'],
  overview:['Хэмжилт хадгалах үед хянах бичлэгийн тоо хэрхэн нэмэгдэхийг харна уу.','Save a capture and watch the review count change.'],
  monitoring:['Ачаалал, гэмтлийн эрчмийг өөрчилж RMS болон дохиоллыг ажиглаарай.','Change load and severity to see how RMS and alerts respond.'],
  datasets:['Ижил долоон төлөв дээр сургасан гурван загварын үнэлгээг харьцуулна уу.','Compare the three models trained on seven simulated states.'],
  ai:['Загварын оноог өгсөн нөхцөлтэй тулгана уу. Энд тайлбарыг дотоодод бэлтгэнэ.','Compare model scores to the injected condition. Teaching notes are local.'],
  review:['Виртуал хэмжилтийг зөвшөөрөх эсвэл давтан хэмжүүлэх шийдвэр гаргана уу.','Approve the virtual capture or request a retake.'],
  report:['Хяналтын төлөвтэй сургалтын тайланг VIRTUAL тэмдэглэгээтэй татна уу.','Export a marked VIRTUAL report including the review status.'],
  excel:['Виртуал долгион, FFT, PSD-ийг нэг Excel файлаар татаж үзээрэй.','Export one workbook containing the virtual waveform, FFT and PSD.'],
  admin:['Зөвхөн энэ хуудсанд хийсэн виртуал үйлдлийн бүртгэлийг шалгана уу.','Inspect the virtual activity log for this page only.'],
};
