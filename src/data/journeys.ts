import { getLocationById } from './locations';
import type { GeoLocation } from '@/types/terra';

export interface Journey {
  id: string;
  title: string;
  route: string;
  stops: { place: GeoLocation; note: string }[];
}

export interface JourneyPosition {
  journey: Journey;
  index: number;
}

function stop(id: string, note: string) {
  const place = getLocationById(id);
  if (!place) throw new Error('Unknown journey stop ' + id);
  return { place, note };
}

export const JOURNEYS: Journey[] = [
  {
    id: 'pacific',
    route: 'Fuji to the Andes',
    title: 'Ring of Fire',
    stops: [
      stop('fuji', 'Start on Honshu. The Pacific and Philippine Sea plates descend beneath Japan, feeding a chain of volcanoes that includes Fuji.'),
      stop('mariana-trench', 'Follow the island arc south. East of the Mariana Islands, the Pacific Plate bends down into the deepest ocean trench on Earth.'),
      stop('andes', 'Cross the Pacific to South America. Here the Nazca Plate dives beneath the continent, helping lift the Andes along its western edge.'),
    ],
  },
  {
    id: 'latitude',
    route: 'Svalbard to the Amazon',
    title: 'From ice to rainforest',
    stops: [
      stop('svalbard', 'Look for the long inlets cut by glaciers. Scrub the date between June and December to compare the midnight sun and polar night.'),
      stop('sahara-eye', 'Follow the coast of Africa south to the Sahara. The circular Eye of the Sahara marks layers of rock exposed by erosion.'),
      stop('amazon', 'Cross the Atlantic to the Amazon basin. Near the equator the length of daylight changes little between the solstices. Compare it with Svalbard.'),
    ],
  },
  {
    id: 'spaceports',
    route: 'Kourou to Baikonur',
    title: 'Routes to space',
    stops: [
      stop('kourou', 'French Guiana lies close to the equator, where Earth’s surface moves east fastest. Rockets flying east start with that speed.'),
      stop('ksc', 'Follow the Atlantic north to Florida. The Indian River Lagoon separates Kennedy Space Center on Merritt Island from the mainland.'),
      stop('baikonur', 'Travel inland to the Kazakh steppe. Baikonur sent the first satellite into orbit in 1957 and the first human into space in 1961.'),
    ],
  },
];
