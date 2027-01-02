import { mesh } from 'topojson-client';
import { unwrap } from './land-path.ts';
import { polygonsOf, type World } from './land.ts';

/** ISO 3166's two letters and number for each country: the feed speaks in letters, the map in numbers. */
const CODES =
  'AD020AE784AF004AG028AI660AL008AM051AO024AQ010AR032AS016AT040AU036AW533AX248AZ031BA070BB052BD050BE056' +
  'BF854BG100BH048BI108BJ204BL652BM060BN096BO068BQ535BR076BS044BT064BV074BW072BY112BZ084CA124CC166CD180' +
  'CF140CG178CH756CI384CK184CL152CM120CN156CO170CR188CU192CV132CW531CX162CY196CZ203DE276DJ262DK208DM212' +
  'DO214DZ012EC218EE233EG818EH732ER232ES724ET231FI246FJ242FK238FM583FO234FR250GA266GB826GD308GE268GF254' +
  'GG831GH288GI292GL304GM270GN324GP312GQ226GR300GS239GT320GU316GW624GY328HK344HM334HN340HR191HT332HU348' +
  'ID360IE372IL376IM833IN356IO086IQ368IR364IS352IT380JE832JM388JO400JP392KE404KG417KH116KI296KM174KN659' +
  'KP408KR410KW414KY136KZ398LA418LB422LC662LI438LK144LR430LS426LT440LU442LV428LY434MA504MC492MD498ME499' +
  'MF663MG450MH584MK807ML466MM104MN496MO446MP580MQ474MR478MS500MT470MU480MV462MW454MX484MY458MZ508NA516' +
  'NC540NE562NF574NG566NI558NL528NO578NP524NR520NU570NZ554OM512PA591PE604PF258PG598PH608PK586PL616PM666' +
  'PN612PR630PS275PT620PW585PY600QA634RE638RO642RS688RU643RW646SA682SB090SC690SD729SE752SG702SH654SI705' +
  'SJ744SK703SL694SM674SN686SO706SR740SS728ST678SV222SX534SY760SZ748TC796TD148TF260TG768TH764TJ762TK772' +
  'TL626TM795TN788TO776TR792TT780TV798TW158TZ834UA804UG800UM581US840UY858UZ860VA336VC670VE862VG092VI850' +
  'VN704VU548WF876WS882YE887YT175ZA710ZM894ZW716';
const LETTERS = new Map(Array.from(CODES.matchAll(/(..)(\d{3})/g), ([, cc, number]) => [Number(number), cc]));

interface Shape {
  cc: string;
  /** Its parts, each an outer ring and its holes, with the box around it. */
  polygons: { rings: number[][][]; west: number; east: number; south: number; north: number }[];
}

/** Which country a place is in, and the outline of each. */
export class Countries {
  private readonly topo: World;
  private readonly shapes: Shape[];

  constructor(topo: World) {
    this.topo = topo;
    this.shapes = topo.objects.countries.geometries.flatMap((g) => {
      const cc = LETTERS.get(Number(g.id));
      if (!cc) return []; // a few disputed places have no code
      const parts = polygonsOf(topo, { type: 'GeometryCollection', geometries: [g] }).flat();
      return [{ cc, polygons: parts.map((part) => boxed(part.map(unwrap))) }];
    });
  }

  /** The country at a place, or null at sea. */
  at(lon: number, lat: number): string | null {
    const inside = ({ rings, west, east, south, north }: Shape['polygons'][number]) =>
      lat >= south &&
      lat <= north &&
      // An outline across the date line runs on past ±180, so a place may lie a turn to the side.
      [lon - 360, lon, lon + 360].some((x) => x >= west && x <= east && rings.filter((ring) => encloses(ring, x, lat)).length % 2 === 1);
    return this.shapes.find((s) => s.polygons.some(inside))?.cc ?? null;
  }

  /** A country's coast and borders as lines in lon/lat; none if it is too small for the map. */
  outline(cc: string): number[][][] {
    const shape = this.topo.objects.countries.geometries.find((g) => LETTERS.get(Number(g.id)) === cc);
    return shape ? mesh(this.topo, shape as never).coordinates : [];
  }
}

const boxed = (rings: number[][][]) => {
  const [lons, lats] = [0, 1].map((i) => rings[0].map((p) => p[i]));
  return { rings, west: Math.min(...lons), east: Math.max(...lons), south: Math.min(...lats), north: Math.max(...lats) };
};

/** Whether a ring goes round a point: a line from it crosses the ring an odd number of times. */
const encloses = (ring: number[][], x: number, y: number) => {
  let odd = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, ay] = ring[i];
    const [bx, by] = ring[j];
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) odd = !odd;
  }
  return odd;
};
