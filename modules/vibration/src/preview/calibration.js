import { timestamp } from './input-validation.js';

export function calibrationApplies(calibration, pointId, sensorId, measuredAt) {
  const measured = timestamp(measuredAt);
  return !!calibration && calibration.pointId === pointId && calibration.sensorId === sensorId
    && Number.isFinite(measured) && measured >= timestamp(calibration.validFrom)
    && measured < timestamp(calibration.validBefore) && !!calibration.certificate?.sha256;
}

export function calibrationRangeFlags(channels, calibration) {
  return channels.flatMap(channel => {
    const channelRef = String(channel.sourceColumn);
    if (!calibration || calibration.unit !== channel.unit) return [{
      code: 'CALIBRATION_UNVERIFIED', detail: 'Сувагт таарах хүчинтэй калибровк баталгаажаагүй. / No matching valid channel calibration was verified.',
      channelRef,
    }];
    const { min, max } = calibration;
    let outside = 0, boundary = 0;
    for (const value of channel.signal) {
      if (value < min || value > max) outside++;
      else if (value === min || value === max) boundary++;
    }
    if (!outside && !boundary) return [];
    return [{
      code: outside ? 'SENSOR_RANGE_EXCEEDED' : 'SENSOR_RANGE_BOUNDARY',
      detail: outside ? 'Мэдрэгчийн баталсан хүрээнээс хэтэрсэн дээж байна. / Samples exceed the certified sensor range.'
        : 'Мэдрэгчийн баталсан хүрээний захын утга байна. / Samples reach a certified range boundary.',
      channelRef, count: outside || boundary,
    }];
  });
}
