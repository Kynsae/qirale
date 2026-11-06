import { Injectable } from '@angular/core';
import type { Satellite } from '../models/satellite';
import { classifyOrbitalRegime } from '../orbit/orbital-regime';
import { classifySatelliteNetwork } from '../network/satellite-network';

const SATELLITE_COLUMNS = [
  'ID',
  'TYPE',
  'NAME',
  'COUNTRY_CODE',
  'LAUNCH_DATE',
  'LAUNCH_SITE',
  'PERIOD',
  'INCLINATION',
  'APOGEE',
  'PERIGEE',
  'EPOCH',
  'MEAN_MOTION',
  'ECCENTRICITY',
  'RA_OF_ASC_NODE',
  'ARG_OF_PERICENTER',
  'MEAN_ANOMALY',
  'REV_AT_EPOCH',
  'BSTAR',
  'MEAN_MOTION_DOT',
  'MEAN_MOTION_DDOT',
  'SEMIMAJOR_AXIS',
  'APOAPSIS',
  'PERIAPSIS',
] as const;

@Injectable({ providedIn: 'root' })
export class CSVConverter {
  parse(csvData: string): Satellite[] {
    const [headerRow, ...dataRows] = parseCsvRows(csvData.replace(/^\uFEFF/, ''));
    if (!headerRow) {
      throw new Error('The satellite CSV is empty or has no header.');
    }

    const columnIndexes = new Map(headerRow.map((column, index) => [column.trim(), index]));
    for (const column of SATELLITE_COLUMNS) {
      if (!columnIndexes.has(column)) {
        throw new Error(`The satellite CSV is missing the "${column}" column.`);
      }
    }

    const rows = dataRows.filter((row) => row.some((value) => value.trim() !== ''));
    return rows.map((row, index) => {
      const csvRowNumber = index + 2;
      const get = (column: (typeof SATELLITE_COLUMNS)[number]): string => {
        const columnIndex = columnIndexes.get(column);
        if (columnIndex === undefined || columnIndex >= row.length) {
          throw new Error(`Satellite CSV row ${csvRowNumber} is missing "${column}".`);
        }
        return row[columnIndex].trim();
      };
      const number = (column: (typeof SATELLITE_COLUMNS)[number]): number | null => {
        const value = get(column);
        if (!value) return null;

        const parsed = Number(value);
        if (!Number.isFinite(parsed)) {
          throw new Error(`Invalid number in satellite CSV row ${csvRowNumber}, column "${column}".`);
        }
        return parsed;
      };
      const type = number('TYPE');
      if (type === null) {
        throw new Error(`Satellite CSV row ${csvRowNumber} has no object type.`);
      }

      const name = get('NAME');
      const satellite = {
        id: get('ID'),
        type,
        name,
        network: classifySatelliteNetwork(name),
        countryCode: get('COUNTRY_CODE'),
        launchDate: get('LAUNCH_DATE'),
        launchSite: get('LAUNCH_SITE'),
        period: number('PERIOD'),
        inclination: number('INCLINATION'),
        apogee: number('APOGEE'),
        perigee: number('PERIGEE'),
        epoch: number('EPOCH'),
        meanMotion: number('MEAN_MOTION'),
        eccentricity: number('ECCENTRICITY'),
        raOfAscNode: number('RA_OF_ASC_NODE'),
        argOfPericenter: number('ARG_OF_PERICENTER'),
        meanAnomaly: number('MEAN_ANOMALY'),
        revAtEpoch: number('REV_AT_EPOCH'),
        bstar: number('BSTAR'),
        meanMotionDot: number('MEAN_MOTION_DOT'),
        meanMotionDdot: number('MEAN_MOTION_DDOT'),
        semimajorAxis: number('SEMIMAJOR_AXIS'),
        apoapsis: number('APOAPSIS'),
        periapsis: number('PERIAPSIS'),
      };

      return {
        ...satellite,
        orbitalRegime: classifyOrbitalRegime(satellite),
      };
    });
  }
}

function parseCsvRows(csv: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let insideQuotes = false;

  for (let index = 0; index < csv.length; index += 1) {
    const character = csv[index];

    if (insideQuotes) {
      if (character === '"' && csv[index + 1] === '"') {
        field += '"';
        index += 1;
      } else if (character === '"') {
        insideQuotes = false;
      } else {
        field += character;
      }
      continue;
    }

    if (character === '"' && field.length === 0) {
      insideQuotes = true;
    } else if (character === ',') {
      row.push(field);
      field = '';
    } else if (character === '\n' || character === '\r') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      if (character === '\r' && csv[index + 1] === '\n') index += 1;
    } else {
      field += character;
    }
  }

  if (insideQuotes) {
    throw new Error('The satellite CSV contains an unterminated quoted field.');
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  return rows;
}
