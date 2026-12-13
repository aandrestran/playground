import { haversineDistanceKm } from '@/engine/math/geo';
import type { GeoLocation } from '@/types/terra';

export const GLOBAL_LOCATIONS: GeoLocation[] = [
  // Major Cities
  { id: 'nyc', name: 'New York City', country: 'United States', region: 'North America', category: 'city', lat: 40.7128, lon: -74.006, elevationM: 10, summary: 'Atlantic metropolis on the Hudson estuary; dense Black Marble corridor.' },
  { id: 'sf', name: 'San Francisco', country: 'United States', region: 'North America', category: 'city', lat: 37.7749, lon: -122.4194, elevationM: 16, summary: 'Pacific coastal bay framed by the Golden Gate strait and Coast Ranges.' },
  { id: 'la', name: 'Los Angeles', country: 'United States', region: 'North America', category: 'city', lat: 34.0522, lon: -118.2437, elevationM: 89, summary: 'Southern California basin bordered by the San Gabriel Mountains and Pacific.' },
  { id: 'chicago', name: 'Chicago', country: 'United States', region: 'North America', category: 'city', lat: 41.8781, lon: -87.6298, elevationM: 181, summary: 'Great Lakes hub along the southwestern shore of Lake Michigan.' },
  { id: 'miami', name: 'Miami', country: 'United States', region: 'North America', category: 'city', lat: 25.7617, lon: -80.1918, elevationM: 2, summary: 'Subtropical Atlantic gateway adjacent to the Bahamas turquoise shoals.' },
  { id: 'toronto', name: 'Toronto', country: 'Canada', region: 'North America', category: 'city', lat: 43.6532, lon: -79.3832, elevationM: 76, summary: 'Northwestern Lake Ontario urban corridor.' },
  { id: 'mexico-city', name: 'Mexico City', country: 'Mexico', region: 'North America', category: 'city', lat: 19.4326, lon: -99.1332, elevationM: 2240, summary: 'High-altitude Valley of Mexico plateau ringed by volcanic peaks.' },
  { id: 'london', name: 'London', country: 'United Kingdom', region: 'Europe', category: 'city', lat: 51.5074, lon: -0.1278, elevationM: 11, summary: 'Thames basin straddling the historic Greenwich Prime Meridian (0° lon).' },
  { id: 'paris', name: 'Paris', country: 'France', region: 'Europe', category: 'city', lat: 48.8566, lon: 2.3522, elevationM: 35, summary: 'Seine river basin glowing as Western Europe’s brightest radial night node.' },
  { id: 'berlin', name: 'Berlin', country: 'Germany', region: 'Europe', category: 'city', lat: 52.52, lon: 13.405, elevationM: 34, summary: 'Northern European plain metropolis along the Spree.' },
  { id: 'madrid', name: 'Madrid', country: 'Spain', region: 'Europe', category: 'city', lat: 40.4168, lon: -3.7038, elevationM: 667, summary: 'Central Iberian Meseta plateau overlooking the Sierra de Guadarrama.' },
  { id: 'rome', name: 'Rome', country: 'Italy', region: 'Europe', category: 'city', lat: 41.9028, lon: 12.4964, elevationM: 21, summary: 'Central Italian peninsula near the Tyrrhenian Sea.' },
  { id: 'zurich', name: 'Zurich', country: 'Switzerland', region: 'Europe', category: 'city', lat: 47.3769, lon: 8.5417, elevationM: 408, summary: 'Alpine foreland gateway at the northern tip of Lake Zurich.' },
  { id: 'istanbul', name: 'Istanbul', country: 'Turkey', region: 'Eurasia', category: 'city', lat: 41.0082, lon: 28.9784, elevationM: 40, summary: 'Transcontinental city bridging Europe and Asia across the Bosphorus Strait.' },
  { id: 'reykjavik', name: 'Reykjavik', country: 'Iceland', region: 'Europe', category: 'city', lat: 64.1466, lon: -21.9426, elevationM: 14, summary: 'World’s northernmost capital, sitting directly beneath the auroral oval.' },
  { id: 'tromso', name: 'Tromsø', country: 'Norway', region: 'Europe', category: 'city', lat: 69.6492, lon: 18.9553, elevationM: 6, summary: 'Arctic fjord observatory renowned for winter Aurora Borealis curtains.' },
  { id: 'moscow', name: 'Moscow', country: 'Russia', region: 'Europe', category: 'city', lat: 55.7558, lon: 37.6173, elevationM: 156, summary: 'East European Plain hub forming an iconic radial web of night lights.' },
  { id: 'cairo', name: 'Cairo', country: 'Egypt', region: 'Africa', category: 'city', lat: 30.0444, lon: 31.2357, elevationM: 23, summary: 'Apex of the Nile Delta—one of the most recognizable night features from orbit.' },
  { id: 'cape-town', name: 'Cape Town', country: 'South Africa', region: 'Africa', category: 'city', lat: -33.9249, lon: 18.4241, elevationM: 25, summary: 'Table Mountain peninsula where the Atlantic and Indian Ocean currents meet.' },
  { id: 'lagos', name: 'Lagos', country: 'Nigeria', region: 'Africa', category: 'city', lat: 6.5244, lon: 3.3792, elevationM: 11, summary: 'West African coastal megacity bordering the Gulf of Guinea.' },
  { id: 'nairobi', name: 'Nairobi', country: 'Kenya', region: 'Africa', category: 'city', lat: -1.2921, lon: 36.8219, elevationM: 1795, summary: 'East African highland city along the edge of the Great Rift Valley.' },
  { id: 'dubai', name: 'Dubai', country: 'United Arab Emirates', region: 'Middle East', category: 'city', lat: 25.2048, lon: 55.2708, elevationM: 5, summary: 'Persian Gulf desert coast with engineered islands visible from LEO.' },
  { id: 'mumbai', name: 'Mumbai', country: 'India', region: 'Asia', category: 'city', lat: 19.076, lon: 72.8777, elevationM: 14, summary: 'Arabian Sea archipelago metropolis backed by the Western Ghats.' },
  { id: 'delhi', name: 'New Delhi', country: 'India', region: 'Asia', category: 'city', lat: 28.6139, lon: 77.209, elevationM: 216, summary: 'Indo-Gangetic Plain capital south of the Himalayan foothills.' },
  { id: 'singapore', name: 'Singapore', country: 'Singapore', region: 'Asia', category: 'city', lat: 1.3521, lon: 103.8198, elevationM: 15, summary: 'Equatorial maritime crossroads at the tip of the Malay Peninsula.' },
  { id: 'bangkok', name: 'Bangkok', country: 'Thailand', region: 'Asia', category: 'city', lat: 13.7563, lon: 100.5018, elevationM: 2, summary: 'Chao Phraya river delta on the Gulf of Thailand.' },
  { id: 'beijing', name: 'Beijing', country: 'China', region: 'Asia', category: 'city', lat: 39.9042, lon: 116.4074, elevationM: 43, summary: 'Northern edge of the North China Plain backed by the Yanshan Mountains.' },
  { id: 'shanghai', name: 'Shanghai', country: 'China', region: 'Asia', category: 'city', lat: 31.2304, lon: 121.4737, elevationM: 4, summary: 'Yangtze River estuary facing the East China Sea.' },
  { id: 'hong-kong', name: 'Hong Kong', country: 'China', region: 'Asia', category: 'city', lat: 22.3193, lon: 114.1694, elevationM: 32, summary: 'Pearl River Delta harbor surrounded by steep granite peaks.' },
  { id: 'seoul', name: 'Seoul', country: 'South Korea', region: 'Asia', category: 'city', lat: 37.5665, lon: 126.978, elevationM: 38, summary: 'Han River basin in stark nocturnal contrast across the 38th parallel.' },
  { id: 'tokyo', name: 'Tokyo', country: 'Japan', region: 'Asia', category: 'city', lat: 35.6762, lon: 139.6503, elevationM: 40, summary: 'Kanto Plain megacity beside Tokyo Bay and Mount Fuji.' },
  { id: 'sydney', name: 'Sydney', country: 'Australia', region: 'Oceania', category: 'city', lat: -33.8688, lon: 151.2093, elevationM: 19, summary: 'Tasman Sea ria harbor framed by the Blue Mountains.' },
  { id: 'auckland', name: 'Auckland', country: 'New Zealand', region: 'Oceania', category: 'city', lat: -36.8509, lon: 174.7645, elevationM: 26, summary: 'Volcanic isthmus linking the Tasman Sea and Pacific Ocean.' },
  { id: 'rio', name: 'Rio de Janeiro', country: 'Brazil', region: 'South America', category: 'city', lat: -22.9068, lon: -43.1729, elevationM: 11, summary: 'Guanabara Bay coastal amphitheater beneath granite monoliths.' },
  { id: 'sao-paulo', name: 'São Paulo', country: 'Brazil', region: 'South America', category: 'city', lat: -23.5505, lon: -46.6333, elevationM: 760, summary: 'South America’s largest urban plateau inland from the Serra do Mar.' },
  { id: 'buenos-aires', name: 'Buenos Aires', country: 'Argentina', region: 'South America', category: 'city', lat: -34.6037, lon: -58.3816, elevationM: 25, summary: 'Western shore of the wide Río de la Plata estuary.' },
  { id: 'santiago', name: 'Santiago', country: 'Chile', region: 'South America', category: 'city', lat: -33.4489, lon: -70.6693, elevationM: 570, summary: 'Central Valley basin directly beneath the towering snow-capped Andes.' },
  { id: 'lima', name: 'Lima', country: 'Peru', region: 'South America', category: 'city', lat: -12.0464, lon: -77.0428, elevationM: 154, summary: 'Arid Pacific coastal terrace adjacent to the Peruvian Andes.' },
  { id: 'honolulu', name: 'Honolulu', country: 'United States', region: 'Pacific', category: 'city', lat: 21.3069, lon: -157.8583, elevationM: 6, summary: 'Mid-Pacific volcanic archipelago surrounded by deep abyssal plains.' },
  { id: 'anchorage', name: 'Anchorage', country: 'United States', region: 'North America', category: 'city', lat: 61.2181, lon: -149.9003, elevationM: 31, summary: 'Cook Inlet gateway framed by the Chugach Mountains and Denali.' },

  // Natural Wonders, Peaks & Geologic Features
  { id: 'everest', name: 'Mount Everest & Himalayas', country: 'Nepal / China', region: 'Asia', category: 'natural', lat: 27.9881, lon: 86.925, elevationM: 8849, summary: 'Highest point on Earth (+8,849 m) crowning the Himalayan tectonic arc.', cameraDistance: 1.55 },
  { id: 'tibetan-plateau', name: 'Tibetan Plateau', country: 'China', region: 'Asia', category: 'natural', lat: 33.0, lon: 88.0, elevationM: 4500, summary: '“Roof of the World”—Earth’s highest and broadest elevated plateau.', cameraDistance: 1.85 },
  { id: 'andes', name: 'Andes Cordillera (Aconcagua)', country: 'Argentina / Chile', region: 'South America', category: 'natural', lat: -32.6532, lon: -70.0109, elevationM: 6961, summary: 'Longest continental mountain range sculpted by Nazca subduction.', cameraDistance: 1.7 },
  { id: 'alps', name: 'European Alps (Mont Blanc)', country: 'France / Italy / Switzerland', region: 'Europe', category: 'natural', lat: 45.8326, lon: 6.8652, elevationM: 4808, summary: 'Glaciated crescent separating Central Europe from the Mediterranean.', cameraDistance: 1.6 },
  { id: 'rockies', name: 'Rocky Mountains', country: 'United States / Canada', region: 'North America', category: 'natural', lat: 39.1178, lon: -106.4454, elevationM: 4401, summary: 'Continental Divide cordillera spanning western North America.', cameraDistance: 1.85 },
  { id: 'grand-canyon', name: 'Grand Canyon', country: 'United States', region: 'North America', category: 'natural', lat: 36.1069, lon: -112.1129, elevationM: 2100, summary: 'Colorado River gorge carved into the Colorado Plateau.' },
  { id: 'amazon', name: 'Amazon Basin', country: 'Brazil / Peru', region: 'South America', category: 'natural', lat: -3.4653, lon: -62.2159, elevationM: 60, summary: 'Earth’s largest tropical rainforest and river watershed.' },
  { id: 'sahara-eye', name: 'Richat Structure (Eye of Sahara)', country: 'Mauritania', region: 'Africa', category: 'natural', lat: 21.124, lon: -11.402, elevationM: 400, summary: '40-km concentric geological dome famous as an astronaut landmark.', cameraDistance: 1.65 },
  { id: 'kilimanjaro', name: 'Mount Kilimanjaro', country: 'Tanzania', region: 'Africa', category: 'natural', lat: -3.0674, lon: 37.3556, elevationM: 5895, summary: 'Africa’s highest free-standing stratovolcano rising above savanna plains.' },
  { id: 'great-barrier-reef', name: 'Great Barrier Reef', country: 'Australia', region: 'Oceania', category: 'natural', lat: -18.2871, lon: 147.6992, elevationM: 0, summary: '2,300-km Coral Sea reef system clearly visible from low Earth orbit.', cameraDistance: 1.8 },
  { id: 'mariana-trench', name: 'Mariana Trench (Challenger Deep)', country: 'Western Pacific', region: 'Pacific', category: 'natural', lat: 11.3733, lon: 142.5917, elevationM: -10984, summary: 'Deepest oceanic trench on Earth (−10,984 m below sea level).' },
  { id: 'galapagos', name: 'Galápagos Islands', country: 'Ecuador', region: 'Pacific', category: 'natural', lat: -0.9538, lon: -90.9656, elevationM: 1707, summary: 'Equatorial volcanic archipelago perched on the Nazca Plate.' },
  { id: 'greenland', name: 'Greenland Ice Sheet', country: 'Greenland', region: 'Arctic', category: 'natural', lat: 72.5, lon: -42.5, elevationM: 3200, summary: 'Second-largest continental ice sheet on Earth, dominating North Atlantic albedo.' },
  { id: 'svalbard', name: 'Svalbard Archipelago', country: 'Norway', region: 'Arctic', category: 'natural', lat: 78.2232, lon: 15.6267, elevationM: 28, summary: 'High-Arctic polar satellite ground station and global seed vault.' },
  { id: 'mcmurdo', name: 'McMurdo Station (Antarctica)', country: 'Antarctica', region: 'Antarctica', category: 'landmark', lat: -77.8419, lon: 166.6863, elevationM: 10, summary: 'Antarctic research hub beside Mount Erebus under the Aurora Australis oval.' },
  { id: 'south-pole', name: 'Amundsen–Scott South Pole', country: 'Antarctica', region: 'Antarctica', category: 'landmark', lat: -89.99, lon: 0.0, elevationM: 2835, summary: 'Earth’s geographic South Pole atop the 2.8-km Antarctic ice plateau.' },
  { id: 'fuji', name: 'Mount Fuji', country: 'Japan', region: 'Asia', category: 'natural', lat: 35.3606, lon: 138.7274, elevationM: 3776, summary: 'Iconic symmetrical stratovolcano southwest of Tokyo.' },
  { id: 'giza', name: 'Pyramids of Giza', country: 'Egypt', region: 'Africa', category: 'landmark', lat: 29.9792, lon: 31.1342, elevationM: 60, summary: 'Ancient limestone plateau bordering the Nile floodplain.' },
  { id: 'machu-picchu', name: 'Machu Picchu', country: 'Peru', region: 'South America', category: 'landmark', lat: -13.1631, lon: -72.545, elevationM: 2430, summary: '15th-century Incan citadel perched above the Urubamba River gorge.' },

  // Spaceports & Ground Observatories
  { id: 'ksc', name: 'Kennedy Space Center', country: 'United States', region: 'North America', category: 'spaceport', lat: 28.5729, lon: -80.649, elevationM: 3, summary: 'NASA’s primary orbital launch complex on Florida’s Space Coast.' },
  { id: 'starbase', name: 'Starbase (Boca Chica)', country: 'United States', region: 'North America', category: 'spaceport', lat: 25.9972, lon: -97.1561, elevationM: 2, summary: 'Gulf Coast super-heavy orbital launch facility at the Rio Grande delta.' },
  { id: 'vandenberg', name: 'Vandenberg Space Force Base', country: 'United States', region: 'North America', category: 'spaceport', lat: 34.742, lon: -120.5724, elevationM: 112, summary: 'California polar and sun-synchronous orbital launch range.' },
  { id: 'kourou', name: 'Guiana Space Centre (Kourou)', country: 'French Guiana', region: 'South America', category: 'spaceport', lat: 5.2322, lon: -52.7693, elevationM: 14, summary: 'ESA equatorial spaceport harnessing Earth’s peak rotational velocity.' },
  { id: 'baikonur', name: 'Baikonur Cosmodrome', country: 'Kazakhstan', region: 'Asia', category: 'spaceport', lat: 45.9646, lon: 63.3052, elevationM: 90, summary: 'Historic steppe spaceport—launch site of Sputnik, Vostok 1, and Soyuz.' },
  { id: 'tanegashima', name: 'Tanegashima Space Center', country: 'Japan', region: 'Asia', category: 'spaceport', lat: 30.4009, lon: 130.9777, elevationM: 40, summary: 'JAXA’s coastal island launch complex in southern Kyushu.' },
  { id: 'paranal', name: 'Paranal Observatory (Atacama)', country: 'Chile', region: 'South America', category: 'landmark', lat: -24.6275, lon: -70.4044, elevationM: 2635, summary: 'Hyper-arid Atacama Desert peak hosting ESO’s Very Large Telescope.' },
  { id: 'mauna-kea', name: 'Mauna Kea Observatories', country: 'United States', region: 'Pacific', category: 'landmark', lat: 19.8207, lon: -155.4681, elevationM: 4207, summary: 'Hawaiian volcanic summit rising above 40% of Earth’s atmosphere.' },
];

export function searchLocations(query: string, limit = 8): GeoLocation[] {
  const q = query.trim().toLowerCase();
  if (!q) return GLOBAL_LOCATIONS.slice(0, limit);

  const scored = GLOBAL_LOCATIONS.map((loc) => {
    const name = loc.name.toLowerCase();
    const country = loc.country.toLowerCase();
    const region = loc.region.toLowerCase();
    const cat = loc.category.toLowerCase();

    let score = 0;
    if (name === q) score = 100;
    else if (name.startsWith(q)) score = 80;
    else if (name.includes(q)) score = 60;
    else if (country.startsWith(q)) score = 45;
    else if (country.includes(q)) score = 30;
    else if (region.includes(q) || cat.includes(q)) score = 20;

    return { loc, score };
  })
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || a.loc.name.localeCompare(b.loc.name));

  return scored.slice(0, limit).map((entry) => entry.loc);
}

export function findNearestLocation(lat: number, lon: number): {
  location: GeoLocation;
  distanceKm: number;
} {
  let best = GLOBAL_LOCATIONS[0];
  let bestDist = Infinity;

  for (const loc of GLOBAL_LOCATIONS) {
    const d = haversineDistanceKm(lat, lon, loc.lat, loc.lon);
    if (d < bestDist) {
      bestDist = d;
      best = loc;
    }
  }

  return { location: best, distanceKm: bestDist };
}
