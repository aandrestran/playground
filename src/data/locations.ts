import { haversineDistanceKm } from '@/engine/math/geo';
import type { GeoLocation } from '@/types/terra';

/** Base curated rows (ids, coordinates and summaries are stable public identifiers). */
const BASE_LOCATIONS: GeoLocation[] = [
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

type LocationEnrichment = Pick<
  GeoLocation,
  'countryCode' | 'wikiTitle' | 'timezone' | 'population' | 'aliases' | 'highlights'
>;

/**
 * Curated enrichment merged over BASE_LOCATIONS by id.
 * wikiTitle = canonical en.wikipedia title (verified via the REST summary API);
 * population = city proper (or the city's administrative unit), rounded.
 */
const ENRICHMENT: Record<string, LocationEnrichment> = {
  // Major Cities
  nyc: { countryCode: 'US', wikiTitle: 'New York City', timezone: 'America/New_York', population: 8_260_000, aliases: ['NYC', 'New York', 'Big Apple', 'Manhattan'], highlights: ['Most populous US city', 'Statue of Liberty & Central Park', 'Hudson River estuary'] },
  sf: { countryCode: 'US', wikiTitle: 'San Francisco', timezone: 'America/Los_Angeles', population: 808_000, aliases: ['SF', 'San Fran', 'Frisco', 'Bay Area'], highlights: ['Golden Gate Bridge', 'Silicon Valley gateway', 'Fog-wrapped peninsula hills'] },
  la: { countryCode: 'US', wikiTitle: 'Los Angeles', timezone: 'America/Los_Angeles', population: 3_820_000, aliases: ['LA', 'L.A.', 'Hollywood', 'City of Angels'], highlights: ['Hollywood film capital', 'Sprawling basin night lights', 'Griffith Observatory'] },
  chicago: { countryCode: 'US', wikiTitle: 'Chicago', timezone: 'America/Chicago', population: 2_660_000, aliases: ['Windy City', 'Chi-Town'], highlights: ['Lake Michigan lakefront', 'Birthplace of the skyscraper', 'Rail & air hub of the Midwest'] },
  miami: { countryCode: 'US', wikiTitle: 'Miami', timezone: 'America/New_York', population: 455_000, aliases: ['Magic City', 'South Beach'], highlights: ['Art Deco South Beach', 'Biscayne Bay', 'Gateway to the Caribbean'] },
  toronto: { countryCode: 'CA', wikiTitle: 'Toronto', timezone: 'America/Toronto', population: 2_790_000, aliases: ['The Six', 'GTA'], highlights: ['CN Tower', 'Largest Canadian city', 'Lake Ontario waterfront'] },
  'mexico-city': { countryCode: 'MX', wikiTitle: 'Mexico City', timezone: 'America/Mexico_City', population: 9_210_000, aliases: ['CDMX', 'Ciudad de México', 'Tenochtitlan'], highlights: ['Built on Aztec Tenochtitlan', '2,240 m high valley', 'Popocatépetl on the horizon'] },
  london: { countryCode: 'GB', wikiTitle: 'London', timezone: 'Europe/London', population: 8_870_000, aliases: ['Greenwich', 'Londres', 'Big Ben'], highlights: ['Prime Meridian at Greenwich', 'River Thames', 'Tower of London'] },
  paris: { countryCode: 'FR', wikiTitle: 'Paris', timezone: 'Europe/Paris', population: 2_100_000, aliases: ['City of Light', 'Ville Lumière', 'Eiffel Tower'], highlights: ['Eiffel Tower', 'Louvre Museum', 'River Seine'] },
  berlin: { countryCode: 'DE', wikiTitle: 'Berlin', timezone: 'Europe/Berlin', population: 3_780_000, aliases: ['Brandenburg Gate'], highlights: ['Brandenburg Gate', 'Berlin Wall remnants', 'River Spree'] },
  madrid: { countryCode: 'ES', wikiTitle: 'Madrid', timezone: 'Europe/Madrid', population: 3_330_000, aliases: ['Villa y Corte'], highlights: ['Prado Museum', 'Royal Palace', 'Highest EU capital plateau'] },
  rome: { countryCode: 'IT', wikiTitle: 'Rome', timezone: 'Europe/Rome', population: 2_750_000, aliases: ['Roma', 'Eternal City'], highlights: ['Colosseum', 'Surrounds Vatican City', 'River Tiber'] },
  zurich: { countryCode: 'CH', wikiTitle: 'Zurich', timezone: 'Europe/Zurich', population: 436_000, aliases: ['Zürich', 'Zuerich'], highlights: ['Lake Zurich', 'Global finance centre', 'Alpine views'] },
  istanbul: { countryCode: 'TR', wikiTitle: 'Istanbul', timezone: 'Europe/Istanbul', population: 15_660_000, aliases: ['Constantinople', 'Byzantium', 'Bosphorus'], highlights: ['Spans Europe and Asia', 'Hagia Sophia', 'Bosphorus Strait'] },
  reykjavik: { countryCode: 'IS', wikiTitle: 'Reykjavík', timezone: 'Atlantic/Reykjavik', population: 140_000, aliases: ['Reykjavik City'], highlights: ['Northernmost national capital', 'Aurora viewing', 'Geothermal heating'] },
  tromso: { countryCode: 'NO', wikiTitle: 'Tromsø', timezone: 'Europe/Oslo', population: 78_000, aliases: ['Tromsoe', 'Gateway to the Arctic'], highlights: ['Northern Lights capital', 'Polar night & midnight sun', 'Arctic Cathedral'] },
  moscow: { countryCode: 'RU', wikiTitle: 'Moscow', timezone: 'Europe/Moscow', population: 13_100_000, aliases: ['Moskva', 'Kremlin'], highlights: ['Kremlin & Red Square', 'Radial ring-road layout', 'Moskva River'] },
  cairo: { countryCode: 'EG', wikiTitle: 'Cairo', timezone: 'Africa/Cairo', population: 10_100_000, aliases: ['Al-Qahira', 'Qahira'], highlights: ['Head of the Nile Delta', 'Near the Giza pyramids', 'Largest Arab city'] },
  'cape-town': { countryCode: 'ZA', wikiTitle: 'Cape Town', timezone: 'Africa/Johannesburg', population: 4_770_000, aliases: ['Mother City', 'Table Mountain', 'Kaapstad'], highlights: ['Table Mountain', 'Cape of Good Hope', 'Robben Island'] },
  lagos: { countryCode: 'NG', wikiTitle: 'Lagos', timezone: 'Africa/Lagos', population: 15_400_000, aliases: ['Eko'], highlights: ['Largest city in Africa', 'Lagos Lagoon', 'West African commerce hub'] },
  nairobi: { countryCode: 'KE', wikiTitle: 'Nairobi', timezone: 'Africa/Nairobi', population: 4_400_000, aliases: ['Green City in the Sun'], highlights: ['National park inside city limits', 'Great Rift Valley edge', 'East African hub'] },
  dubai: { countryCode: 'AE', wikiTitle: 'Dubai', timezone: 'Asia/Dubai', population: 3_600_000, aliases: ['Palm Jumeirah', 'Burj Khalifa'], highlights: ['Burj Khalifa, tallest building', 'Palm Jumeirah islands', 'Persian Gulf coast'] },
  mumbai: { countryCode: 'IN', wikiTitle: 'Mumbai', timezone: 'Asia/Kolkata', population: 12_440_000, aliases: ['Bombay'], highlights: ['Gateway of India', 'Bollywood film industry', 'Financial capital of India'] },
  delhi: { countryCode: 'IN', wikiTitle: 'New Delhi', timezone: 'Asia/Kolkata', population: 250_000, aliases: ['Delhi', 'NCR'], highlights: ['Capital of India', 'India Gate', 'Yamuna River plain'] },
  singapore: { countryCode: 'SG', wikiTitle: 'Singapore', timezone: 'Asia/Singapore', population: 5_920_000, aliases: ['Lion City', 'Singapura'], highlights: ['City-state on the equator', 'Strait of Malacca shipping', 'Gardens by the Bay'] },
  bangkok: { countryCode: 'TH', wikiTitle: 'Bangkok', timezone: 'Asia/Bangkok', population: 10_500_000, aliases: ['Krung Thep'], highlights: ['Grand Palace', 'Chao Phraya River', 'Floating markets'] },
  beijing: { countryCode: 'CN', wikiTitle: 'Beijing', timezone: 'Asia/Shanghai', population: 21_860_000, aliases: ['Peking', 'Forbidden City'], highlights: ['Forbidden City', 'Great Wall nearby', 'Capital of China'] },
  shanghai: { countryCode: 'CN', wikiTitle: 'Shanghai', timezone: 'Asia/Shanghai', population: 24_870_000, aliases: ['The Bund', 'Pudong'], highlights: ['The Bund waterfront', 'Busiest container port', 'Yangtze River Delta'] },
  'hong-kong': { countryCode: 'HK', wikiTitle: 'Hong Kong', timezone: 'Asia/Hong_Kong', population: 7_500_000, aliases: ['HK', 'HKSAR', 'Victoria Harbour'], highlights: ['Victoria Harbour skyline', 'Most skyscrapers on Earth', 'Victoria Peak'] },
  seoul: { countryCode: 'KR', wikiTitle: 'Seoul', timezone: 'Asia/Seoul', population: 9_390_000, aliases: ['Gangnam'], highlights: ['Han River', 'Gyeongbokgung Palace', 'Bright night lights near the DMZ'] },
  tokyo: { countryCode: 'JP', wikiTitle: 'Tokyo', timezone: 'Asia/Tokyo', population: 14_050_000, aliases: ['Edo'], highlights: ['Largest metropolitan area', 'Shibuya Crossing', 'Mount Fuji views'] },
  sydney: { countryCode: 'AU', wikiTitle: 'Sydney', timezone: 'Australia/Sydney', population: 5_450_000, aliases: ['Harbour City', 'Sydney Opera House'], highlights: ['Sydney Opera House', 'Harbour Bridge', 'Bondi Beach'] },
  auckland: { countryCode: 'NZ', wikiTitle: 'Auckland', timezone: 'Pacific/Auckland', population: 1_700_000, aliases: ['City of Sails', 'Tāmaki Makaurau'], highlights: ['Built on a volcanic field', 'Two harbours', 'Sky Tower'] },
  rio: { countryCode: 'BR', wikiTitle: 'Rio de Janeiro', timezone: 'America/Sao_Paulo', population: 6_210_000, aliases: ['Rio', 'Cidade Maravilhosa', 'Copacabana'], highlights: ['Christ the Redeemer', 'Sugarloaf Mountain', 'Copacabana Beach'] },
  'sao-paulo': { countryCode: 'BR', wikiTitle: 'São Paulo', timezone: 'America/Sao_Paulo', population: 11_450_000, aliases: ['Sampa', 'SP'], highlights: ['Largest city in the Southern Hemisphere', 'Avenida Paulista', 'Brazil’s economic engine'] },
  'buenos-aires': { countryCode: 'AR', wikiTitle: 'Buenos Aires', timezone: 'America/Argentina/Buenos_Aires', population: 3_120_000, aliases: ['BA', 'CABA'], highlights: ['Birthplace of tango', 'Río de la Plata', 'Avenida 9 de Julio'] },
  santiago: { countryCode: 'CL', wikiTitle: 'Santiago', timezone: 'America/Santiago', population: 6_900_000, aliases: ['Santiago de Chile'], highlights: ['Andes backdrop', 'Capital of Chile', 'Cerro San Cristóbal'] },
  lima: { countryCode: 'PE', wikiTitle: 'Lima', timezone: 'America/Lima', population: 10_000_000, aliases: ['City of Kings', 'Ciudad de los Reyes'], highlights: ['Coastal desert capital', 'Historic colonial centre', 'Pacific cliffs of Miraflores'] },
  honolulu: { countryCode: 'US', wikiTitle: 'Honolulu', timezone: 'Pacific/Honolulu', population: 350_000, aliases: ['Oahu', 'Waikiki'], highlights: ['Waikiki Beach', 'Diamond Head crater', 'Pearl Harbor'] },
  anchorage: { countryCode: 'US', wikiTitle: 'Anchorage, Alaska', timezone: 'America/Anchorage', population: 291_000, aliases: ['Alaska'], highlights: ['Largest city in Alaska', 'Chugach Mountains', 'Frequent aurora displays'] },

  // Natural Wonders, Peaks & Geologic Features
  everest: { countryCode: 'NP', wikiTitle: 'Mount Everest', timezone: 'Asia/Kathmandu', aliases: ['Chomolungma', 'Sagarmatha', 'Qomolangma', 'Himalaya', 'Himalayas'], highlights: ['Highest mountain above sea level', 'Nepal–China border summit', 'First ascent 1953'] },
  'tibetan-plateau': { countryCode: 'CN', wikiTitle: 'Tibetan Plateau', timezone: 'Asia/Shanghai', aliases: ['Roof of the World', 'Tibet', 'Qinghai–Tibet Plateau'], highlights: ['Average elevation over 4,500 m', 'Source of major Asian rivers', 'Third Pole ice reserves'] },
  andes: { countryCode: 'AR', wikiTitle: 'Andes', timezone: 'America/Argentina/Mendoza', aliases: ['Aconcagua', 'Andes Mountains', 'Cordillera de los Andes'], highlights: ['Longest continental mountain range', 'Aconcagua 6,961 m', 'Spans seven countries'] },
  alps: { countryCode: 'FR', wikiTitle: 'Alps', timezone: 'Europe/Paris', aliases: ['Mont Blanc', 'Monte Bianco', 'Alpine'], highlights: ['Mont Blanc 4,808 m', 'Glaciers & ski resorts', 'Spans eight countries'] },
  rockies: { countryCode: 'US', wikiTitle: 'Rocky Mountains', timezone: 'America/Denver', aliases: ['Rockies', 'Continental Divide'], highlights: ['Continental Divide', 'Mount Elbert 4,401 m', 'Yellowstone & Banff'] },
  'grand-canyon': { countryCode: 'US', wikiTitle: 'Grand Canyon', timezone: 'America/Phoenix', aliases: ['Colorado River Canyon'], highlights: ['1.8 km deep gorge', 'Two billion years of rock layers', 'National park since 1919'] },
  amazon: { countryCode: 'BR', wikiTitle: 'Amazon basin', timezone: 'America/Manaus', aliases: ['Amazon Rainforest', 'Amazonia', 'Amazon River'], highlights: ['Largest tropical rainforest', 'Largest river by discharge', 'Extraordinary biodiversity'] },
  'sahara-eye': { countryCode: 'MR', wikiTitle: 'Richat Structure', timezone: 'Africa/Nouakchott', aliases: ['Eye of the Sahara', 'Eye of Africa', 'Guelb er Richât', 'Sahara'], highlights: ['40 km concentric rings', 'Eroded geological dome', 'Astronaut landmark'] },
  kilimanjaro: { countryCode: 'TZ', wikiTitle: 'Mount Kilimanjaro', timezone: 'Africa/Dar_es_Salaam', aliases: ['Kilimanjaro', 'Kibo', 'Uhuru Peak'], highlights: ['Highest peak in Africa', 'Free-standing volcano', 'Shrinking summit glaciers'] },
  'great-barrier-reef': { countryCode: 'AU', wikiTitle: 'Great Barrier Reef', timezone: 'Australia/Brisbane', aliases: ['GBR', 'Coral Sea'], highlights: ['Largest coral reef system', 'Visible from orbit', 'UNESCO World Heritage Site'] },
  'mariana-trench': { wikiTitle: 'Mariana Trench', timezone: 'Pacific/Guam', aliases: ['Challenger Deep', 'Marianas Trench'], highlights: ['Deepest point in the ocean', 'Pacific Plate subduction', 'Reached by Trieste in 1960'] },
  galapagos: { countryCode: 'EC', wikiTitle: 'Galápagos Islands', timezone: 'Pacific/Galapagos', aliases: ['Archipiélago de Colón', 'Darwin'], highlights: ['Inspired Darwin’s evolution theory', 'Giant tortoises', 'Active volcanic hotspot'] },
  greenland: { countryCode: 'GL', wikiTitle: 'Greenland ice sheet', timezone: 'America/Nuuk', aliases: ['Greenland', 'Kalaallit Nunaat'], highlights: ['Up to 3 km thick ice', 'Major sea-level contributor', 'Second-largest ice body'] },
  svalbard: { countryCode: 'SJ', wikiTitle: 'Svalbard', timezone: 'Arctic/Longyearbyen', aliases: ['Spitsbergen', 'Longyearbyen', 'Seed Vault'], highlights: ['Global Seed Vault', 'Polar bears', 'Satellite ground station'] },
  mcmurdo: { countryCode: 'AQ', wikiTitle: 'McMurdo Station', timezone: 'Antarctica/McMurdo', aliases: ['McMurdo', 'Ross Island'], highlights: ['Largest Antarctic station', 'Next to Mount Erebus', 'US Antarctic Program hub'] },
  'south-pole': { countryCode: 'AQ', wikiTitle: 'Amundsen–Scott South Pole Station', timezone: 'Antarctica/McMurdo', aliases: ['South Pole', 'Amundsen-Scott', 'Pole Station'], highlights: ['Geographic South Pole', 'Six months of daylight', 'IceCube neutrino observatory'] },
  fuji: { countryCode: 'JP', wikiTitle: 'Mount Fuji', timezone: 'Asia/Tokyo', aliases: ['Fuji', 'Fujisan', 'Fuji-san'], highlights: ['Highest peak in Japan', 'Active stratovolcano', 'UNESCO cultural site'] },
  giza: { countryCode: 'EG', wikiTitle: 'Giza pyramid complex', timezone: 'Africa/Cairo', aliases: ['Great Pyramid', 'Pyramids', 'Sphinx'], highlights: ['Great Pyramid of Khufu', 'Great Sphinx', 'Last standing ancient wonder'] },
  'machu-picchu': { countryCode: 'PE', wikiTitle: 'Machu Picchu', timezone: 'America/Lima', aliases: ['Machu Pichu', 'Inca citadel'], highlights: ['15th-century Inca citadel', 'Andean cloud forest', 'New Seven Wonders'] },

  // Spaceports & Ground Observatories
  ksc: { countryCode: 'US', wikiTitle: 'Kennedy Space Center', timezone: 'America/New_York', aliases: ['KSC', 'Cape Canaveral', 'Space Coast', 'LC-39A'], highlights: ['Apollo & Shuttle launches', 'Launch Complex 39A', 'Vehicle Assembly Building'] },
  starbase: { countryCode: 'US', wikiTitle: 'SpaceX Starbase', timezone: 'America/Chicago', aliases: ['Boca Chica', 'Starship'], highlights: ['SpaceX Starship launch site', 'Gulf of Mexico coast', 'Super Heavy booster catches'] },
  vandenberg: { countryCode: 'US', wikiTitle: 'Vandenberg Space Force Base', timezone: 'America/Los_Angeles', aliases: ['Vandenberg AFB', 'VSFB'], highlights: ['Polar orbit launches', 'Pacific coast range', 'Falcon 9 landing zone'] },
  kourou: { countryCode: 'GF', wikiTitle: 'Guiana Space Centre', timezone: 'America/Cayenne', aliases: ['Kourou', 'CSG', 'Centre Spatial Guyanais', 'Europe’s Spaceport'], highlights: ['Ariane launch site', 'Near-equator rotation boost', 'ESA & CNES operations'] },
  baikonur: { countryCode: 'KZ', wikiTitle: 'Baikonur Cosmodrome', timezone: 'Asia/Qyzylorda', aliases: ['Baikonur', 'Tyuratam', 'Gagarin’s Start'], highlights: ['Sputnik & Gagarin launches', 'Soyuz crew launches', 'Leased by Russia'] },
  tanegashima: { countryCode: 'JP', wikiTitle: 'Tanegashima Space Center', timezone: 'Asia/Tokyo', aliases: ['TNSC', 'JAXA', 'Tanegashima'], highlights: ['H3 & H-IIA launches', 'Largest Japanese launch site', 'Coastal island setting'] },
  paranal: { countryCode: 'CL', wikiTitle: 'Paranal Observatory', timezone: 'America/Santiago', aliases: ['VLT', 'Very Large Telescope', 'ESO', 'Cerro Paranal', 'Atacama'], highlights: ['Very Large Telescope', 'Extremely dry, dark skies', 'European Southern Observatory'] },
  'mauna-kea': { countryCode: 'US', wikiTitle: 'Maunakea Observatories', timezone: 'Pacific/Honolulu', aliases: ['Maunakea', 'Mauna Kea', 'Keck', 'Subaru Telescope'], highlights: ['Keck & Subaru telescopes', '4,207 m summit', 'Above most atmospheric water vapor'] },
};

export const GLOBAL_LOCATIONS: GeoLocation[] = BASE_LOCATIONS.map((base) => ({
  ...base,
  ...ENRICHMENT[base.id],
  source: 'curated' as const,
}));

const BY_ID = new Map<string, GeoLocation>(GLOBAL_LOCATIONS.map((loc) => [loc.id, loc]));

/** Letters that NFD does not decompose into base + combining mark. */
const SPECIAL_FOLDS: Record<string, string> = {
  ø: 'o', Ø: 'o', æ: 'ae', Æ: 'ae', œ: 'oe', Œ: 'oe', ß: 'ss', ł: 'l', Ł: 'l',
  đ: 'd', Đ: 'd', ð: 'd', Ð: 'd', þ: 'th', Þ: 'th', ı: 'i', ħ: 'h', Ħ: 'h',
};

/**
 * Lowercase, strip diacritics (Unicode NFD), fold special letters (ø→o, ß→ss…),
 * collapse punctuation/whitespace to single spaces. 'São Paulo' → 'sao paulo'.
 */
export function foldText(s: string): string {
  if (!s) return '';
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[øØæÆœŒßłŁđĐðÐþÞıħĦ]/g, (ch) => SPECIAL_FOLDS[ch] ?? ch)
    .toLowerCase()
    .replace(/['’‘`.]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

interface SearchIndexEntry {
  loc: GeoLocation;
  name: string;
  aliases: string[];
  wiki: string;
  country: string;
  code: string;
  region: string;
  category: string;
  highlights: string[];
  summary: string;
}

const SEARCH_INDEX: SearchIndexEntry[] = GLOBAL_LOCATIONS.map((loc) => ({
  loc,
  name: foldText(loc.name),
  aliases: (loc.aliases ?? []).map(foldText).filter(Boolean),
  wiki: foldText(loc.wikiTitle ?? ''),
  country: foldText(loc.country),
  code: (loc.countryCode ?? '').toLowerCase(),
  region: foldText(loc.region),
  category: foldText(loc.category),
  highlights: (loc.highlights ?? []).map(foldText).filter(Boolean),
  summary: foldText(loc.summary),
}));

/** Graded text match: exact > prefix > word-prefix > substring (0 = no match). */
function matchGrade(field: string, q: string, exact: number, prefix: number, word: number, sub: number): number {
  if (!field || !q) return 0;
  if (field === q) return exact;
  if (field.startsWith(q)) return prefix;
  if (` ${field}`.includes(` ${q}`)) return word;
  if (q.length >= 3 && field.includes(q)) return sub;
  return 0;
}

function bestOf(fields: string[], q: string, exact: number, prefix: number, word: number, sub: number): number {
  let best = 0;
  for (const f of fields) best = Math.max(best, matchGrade(f, q, exact, prefix, word, sub));
  return best;
}

/** Field priority: name > aliases > wikiTitle > country/code > region/category > highlights > summary. */
function scoreEntry(e: SearchIndexEntry, q: string): number {
  return Math.max(
    matchGrade(e.name, q, 100, 92, 86, 72),
    bestOf(e.aliases, q, 90, 80, 74, 62),
    matchGrade(e.wiki, q, 84, 76, 70, 58),
    matchGrade(e.country, q, 52, 48, 44, 36),
    e.code && e.code === q ? 46 : 0,
    matchGrade(e.region, q, 32, 28, 26, 22),
    matchGrade(e.category, q, 32, 28, 26, 0),
    bestOf(e.highlights, q, 18, 16, 15, 13),
    matchGrade(e.summary, q, 12, 11, 10, 8),
  );
}

/**
 * Ranked, diacritic-insensitive search over the curated catalog.
 * Multi-word queries fall back to AND-matching each token across all fields.
 */
export function searchLocations(query: string, limit = 8): GeoLocation[] {
  const q = foldText(query ?? '');
  if (!q) return GLOBAL_LOCATIONS.slice(0, limit);
  const tokens = q.split(' ').filter(Boolean);

  const scored = SEARCH_INDEX.map((entry) => {
    let score = scoreEntry(entry, q);
    if (score === 0 && tokens.length > 1) {
      let total = 0;
      for (const t of tokens) {
        const s = scoreEntry(entry, t);
        if (s === 0) {
          total = 0;
          break;
        }
        total += s;
      }
      score = total > 0 ? Math.round((total / tokens.length) * 0.6) : 0;
    }
    return { loc: entry.loc, score };
  })
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || a.loc.name.localeCompare(b.loc.name));

  return scored.slice(0, Math.max(0, limit)).map((entry) => entry.loc);
}

/** Curated location by id; also rehydrates `coord-<lat>_<lon>` ids from coordinateToLocation. */
export function getLocationById(id: string): GeoLocation | undefined {
  if (!id) return undefined;
  const hit = BY_ID.get(id);
  if (hit) return hit;
  const m = /^coord-(-?\d+(?:\.\d+)?)_(-?\d+(?:\.\d+)?)$/.exec(id);
  if (m) {
    const lat = Number(m[1]);
    const lon = Number(m[2]);
    if (Math.abs(lat) <= 90 && Math.abs(lon) <= 180) return coordinateToLocation(lat, lon);
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// Coordinate parsing
// ---------------------------------------------------------------------------

type CoordToken =
  | { kind: 'num'; value: number; raw: string }
  | { kind: 'hemi'; value: 'N' | 'S' | 'E' | 'W' }
  | { kind: 'unit'; value: 'deg' | 'min' | 'sec' }
  | { kind: 'sep' };

function tokenizeCoordinates(input: string): CoordToken[] | null {
  const s = input
    .trim()
    .toUpperCase()
    .replace(/[º˚]/g, '°')
    .replace(/[′’‘´`]/g, "'")
    .replace(/(?:''|″|”|“|〃)/g, '"')
    .replace(/[−–—]/g, '-');
  if (!s) return null;

  const tokens: CoordToken[] = [];
  const re = /\s*(?:([+-]?\d+(?:\.\d+)?)|([NSEW])|(°)|(')|(")|([,;]))\s*/y;
  let pos = 0;
  while (pos < s.length) {
    re.lastIndex = pos;
    const m = re.exec(s);
    if (!m || m[0].length === 0) return null;
    pos = re.lastIndex;
    if (m[1] !== undefined) tokens.push({ kind: 'num', value: Number(m[1]), raw: m[1] });
    else if (m[2] !== undefined) tokens.push({ kind: 'hemi', value: m[2] as 'N' | 'S' | 'E' | 'W' });
    else if (m[3] !== undefined) tokens.push({ kind: 'unit', value: 'deg' });
    else if (m[4] !== undefined) tokens.push({ kind: 'unit', value: 'min' });
    else if (m[5] !== undefined) tokens.push({ kind: 'unit', value: 'sec' });
    else tokens.push({ kind: 'sep' });
  }
  // Reject adjacent numbers glued without whitespace (e.g. '1.2.3', '12-3', '12+3').
  if (/\d\.\d+\.|\d[+-]\d/.test(s)) return null;
  return tokens;
}

/** Splits the token stream into exactly two coordinate groups, or null. */
function splitCoordinateGroups(tokens: CoordToken[]): CoordToken[][] | null {
  const seps = tokens.filter((t) => t.kind === 'sep').length;
  if (seps > 1) return null;
  if (seps === 1) {
    const i = tokens.findIndex((t) => t.kind === 'sep');
    return [tokens.slice(0, i), tokens.slice(i + 1)];
  }

  const hemiIdx = tokens.flatMap((t, i) => (t.kind === 'hemi' ? [i] : []));
  if (hemiIdx.length > 0) {
    if (hemiIdx.length !== 2) return null;
    if (hemiIdx[0] === 0) {
      // Leading style: 'N 40 42 51 W 74 0 21'
      return [tokens.slice(0, hemiIdx[1]), tokens.slice(hemiIdx[1])];
    }
    // Trailing style: '40°42′N 74°0′W'
    if (hemiIdx[1] !== tokens.length - 1) return null;
    return [tokens.slice(0, hemiIdx[0] + 1), tokens.slice(hemiIdx[0] + 1)];
  }

  const degIdx = tokens.flatMap((t, i) => (t.kind === 'unit' && t.value === 'deg' ? [i] : []));
  if (degIdx.length > 0) {
    if (degIdx.length !== 2) return null;
    // Second group starts at the number preceding the second degree mark.
    const start = degIdx[1] - 1;
    if (start <= degIdx[0]) return null;
    return [tokens.slice(0, start), tokens.slice(start)];
  }

  if (tokens.some((t) => t.kind !== 'num')) return null;
  if (tokens.length === 2 || tokens.length === 4 || tokens.length === 6) {
    const half = tokens.length / 2;
    return [tokens.slice(0, half), tokens.slice(half)];
  }
  return null;
}

interface ParsedGroup {
  value: number;
  hemi: 'N' | 'S' | 'E' | 'W' | null;
}

function parseCoordinateGroup(group: CoordToken[]): ParsedGroup | null {
  if (group.length === 0) return null;
  let hemi: ParsedGroup['hemi'] = null;
  let body = group;
  if (body[0].kind === 'hemi') {
    hemi = body[0].value;
    body = body.slice(1);
  } else if (body[body.length - 1].kind === 'hemi') {
    hemi = (body[body.length - 1] as { kind: 'hemi'; value: ParsedGroup['hemi'] & string }).value;
    body = body.slice(0, -1);
  }
  if (body.some((t) => t.kind === 'hemi' || t.kind === 'sep')) return null;

  // Assign numbers to deg/min/sec slots, honoring explicit unit marks.
  const slots: (number | null)[] = [null, null, null];
  const raws: string[] = ['', '', ''];
  let next = 0;
  let i = 0;
  while (i < body.length) {
    const t = body[i];
    if (t.kind !== 'num') return null;
    let slot = next;
    const unit = body[i + 1];
    if (unit && unit.kind === 'unit') {
      slot = unit.value === 'deg' ? 0 : unit.value === 'min' ? 1 : 2;
      i += 2;
    } else {
      i += 1;
    }
    if (slot < next || slot > 2 || slots[slot] !== null) return null;
    slots[slot] = t.value;
    raws[slot] = t.raw;
    next = slot + 1;
  }
  const [deg, min, sec] = slots;
  if (deg === null) return null;
  if (min !== null && (min < 0 || min >= 60 || /^[+-]/.test(raws[1]))) return null;
  if (sec !== null && (sec < 0 || sec >= 60 || /^[+-]/.test(raws[2]))) return null;
  if (sec !== null && min === null) return null;
  // Fractional degrees combined with minutes (or fractional minutes with seconds) is ambiguous.
  if (min !== null && !Number.isInteger(deg)) return null;
  if (sec !== null && min !== null && !Number.isInteger(min)) return null;

  const negative = raws[0].startsWith('-');
  if (/^[+-]/.test(raws[0]) && hemi) return null;
  const magnitude = Math.abs(deg) + (min ?? 0) / 60 + (sec ?? 0) / 3600;
  const signed = negative || hemi === 'S' || hemi === 'W' ? -magnitude : magnitude;
  return { value: signed, hemi };
}

/**
 * Parses decimal or DMS coordinate strings, e.g. '35.68, 139.65', '35.68N 139.65E',
 * "40°42'51\"N 74°0'21\"W", 'N 40 42 51 W 74 0 21', '74W 40N'. Hemisphere letters
 * decide which value is latitude; otherwise the first value is latitude.
 * Returns null for anything that is not an unambiguous in-range coordinate pair.
 */
export function parseCoordinateQuery(input: string): { lat: number; lon: number } | null {
  if (typeof input !== 'string' || input.length > 120) return null;
  const tokens = tokenizeCoordinates(input);
  if (!tokens || tokens.filter((t) => t.kind === 'num').length < 2) return null;
  const groups = splitCoordinateGroups(tokens);
  if (!groups) return null;
  const a = parseCoordinateGroup(groups[0]);
  const b = parseCoordinateGroup(groups[1]);
  if (!a || !b) return null;

  const isLat = (h: ParsedGroup['hemi']) => h === 'N' || h === 'S';
  const isLon = (h: ParsedGroup['hemi']) => h === 'E' || h === 'W';
  let lat: number;
  let lon: number;
  if (a.hemi && b.hemi) {
    if (isLat(a.hemi) && isLon(b.hemi)) [lat, lon] = [a.value, b.value];
    else if (isLon(a.hemi) && isLat(b.hemi)) [lat, lon] = [b.value, a.value];
    else return null;
  } else if (a.hemi) {
    [lat, lon] = isLat(a.hemi) ? [a.value, b.value] : [b.value, a.value];
  } else if (b.hemi) {
    [lat, lon] = isLat(b.hemi) ? [b.value, a.value] : [a.value, b.value];
  } else {
    [lat, lon] = [a.value, b.value];
  }

  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  return { lat: lat + 0, lon: lon + 0 };
}

function round4(x: number): number {
  return Math.round(x * 1e4) / 1e4 + 0; // `+ 0` normalizes -0
}

/** Synthetic GeoLocation for an arbitrary coordinate (search result / deep link). */
export function coordinateToLocation(lat: number, lon: number): GeoLocation {
  const la = round4(lat);
  const lo = round4(lon);
  const name = `${Math.abs(la).toFixed(4)}° ${la >= 0 ? 'N' : 'S'}, ${Math.abs(lo).toFixed(4)}° ${lo >= 0 ? 'E' : 'W'}`;
  return {
    id: `coord-${la.toFixed(4)}_${lo.toFixed(4)}`,
    name,
    country: '',
    region: 'Coordinates',
    category: 'region',
    lat: la,
    lon: lo,
    elevationM: null,
    summary: 'Custom coordinate',
    source: 'coordinates',
  };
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
