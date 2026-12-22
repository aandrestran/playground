import type { CountryProfile } from '@/types/terra';

/**
 * Bundled offline ISO-3166-1 alpha-2 country table (zero network, zero keys).
 * Replaces the deprecated restcountries.com v3.1 endpoint.
 * Sources: mledoze/countries (ODbL-1.0) for names/capitals/regions/areas/currencies/languages,
 * World Bank WDI SP.POP.TOTL (CC BY 4.0, 2023–2024) for population.
 *
 * Compact row keys: c=code, n=name, k=capital, r=region, s=subregion, p=population,
 * a=area km², m=currency, l=languages.
 */
interface CompactCountry {
  c: string;
  n: string;
  k?: string;
  r: string;
  s?: string;
  p?: number;
  a?: number;
  m?: string;
  l?: string[];
}

const COMPACT_COUNTRIES: readonly CompactCountry[] = [
  { c: 'AD', n: 'Andorra', k: 'Andorra la Vella', r: 'Europe', s: 'Southern Europe', p: 81938, a: 468, m: 'Euro (EUR)', l: ['Catalan'] },
  { c: 'AE', n: 'United Arab Emirates', k: 'Abu Dhabi', r: 'Asia', s: 'Western Asia', p: 10986400, a: 83600, m: 'United Arab Emirates dirham (AED)', l: ['Arabic'] },
  { c: 'AF', n: 'Afghanistan', k: 'Kabul', r: 'Asia', s: 'Southern Asia', p: 42647492, a: 652230, m: 'Afghan afghani (AFN)', l: ['Dari', 'Pashto', 'Turkmen'] },
  { c: 'AG', n: 'Antigua and Barbuda', k: 'Saint John\'s', r: 'Americas', s: 'Caribbean', p: 93772, a: 442, m: 'Eastern Caribbean dollar (XCD)', l: ['English'] },
  { c: 'AI', n: 'Anguilla', k: 'The Valley', r: 'Americas', s: 'Caribbean', a: 91, m: 'Eastern Caribbean dollar (XCD)', l: ['English'] },
  { c: 'AL', n: 'Albania', k: 'Tirana', r: 'Europe', s: 'Southeast Europe', p: 2377128, a: 28748, m: 'Albanian lek (ALL)', l: ['Albanian'] },
  { c: 'AM', n: 'Armenia', k: 'Yerevan', r: 'Asia', s: 'Western Asia', p: 3033500, a: 29743, m: 'Armenian dram (AMD)', l: ['Armenian'] },
  { c: 'AO', n: 'Angola', k: 'Luanda', r: 'Africa', s: 'Middle Africa', p: 37885849, a: 1246700, m: 'Angolan kwanza (AOA)', l: ['Portuguese'] },
  { c: 'AQ', n: 'Antarctica', r: 'Antarctic', a: 14000000 },
  { c: 'AR', n: 'Argentina', k: 'Buenos Aires', r: 'Americas', s: 'South America', p: 45696159, a: 2780400, m: 'Argentine peso (ARS)', l: ['Guaraní', 'Spanish'] },
  { c: 'AS', n: 'American Samoa', k: 'Pago Pago', r: 'Oceania', s: 'Polynesia', p: 46765, a: 199, m: 'United States dollar (USD)', l: ['English', 'Samoan'] },
  { c: 'AT', n: 'Austria', k: 'Vienna', r: 'Europe', s: 'Central Europe', p: 9177982, a: 83871, m: 'Euro (EUR)', l: ['German'] },
  { c: 'AU', n: 'Australia', k: 'Canberra', r: 'Oceania', s: 'Australia and New Zealand', p: 27194286, a: 7692024, m: 'Australian dollar (AUD)', l: ['English'] },
  { c: 'AW', n: 'Aruba', k: 'Oranjestad', r: 'Americas', s: 'Caribbean', p: 107995, a: 180, m: 'Aruban florin (AWG)', l: ['Dutch', 'Papiamento'] },
  { c: 'AX', n: 'Åland Islands', k: 'Mariehamn', r: 'Europe', s: 'Northern Europe', a: 1580, m: 'Euro (EUR)', l: ['Swedish'] },
  { c: 'AZ', n: 'Azerbaijan', k: 'Baku', r: 'Asia', s: 'Western Asia', p: 10202830, a: 86600, m: 'Azerbaijani manat (AZN)', l: ['Azerbaijani', 'Russian'] },
  { c: 'BA', n: 'Bosnia and Herzegovina', k: 'Sarajevo', r: 'Europe', s: 'Southeast Europe', p: 3164253, a: 51209, m: 'Bosnia and Herzegovina convertible mark (BAM)', l: ['Bosnian', 'Croatian', 'Serbian'] },
  { c: 'BB', n: 'Barbados', k: 'Bridgetown', r: 'Americas', s: 'Caribbean', p: 282467, a: 430, m: 'Barbadian dollar (BBD)', l: ['English'] },
  { c: 'BD', n: 'Bangladesh', k: 'Dhaka', r: 'Asia', s: 'Southern Asia', p: 173562364, a: 147570, m: 'Bangladeshi taka (BDT)', l: ['Bengali'] },
  { c: 'BE', n: 'Belgium', k: 'Brussels', r: 'Europe', s: 'Western Europe', p: 11858610, a: 30528, m: 'Euro (EUR)', l: ['German', 'French', 'Dutch'] },
  { c: 'BF', n: 'Burkina Faso', k: 'Ouagadougou', r: 'Africa', s: 'Western Africa', p: 23548781, a: 272967, m: 'West African CFA franc (XOF)', l: ['French'] },
  { c: 'BG', n: 'Bulgaria', k: 'Sofia', r: 'Europe', s: 'Southeast Europe', p: 6441421, a: 110879, m: 'Euro (EUR)', l: ['Bulgarian'] },
  { c: 'BH', n: 'Bahrain', k: 'Manama', r: 'Asia', s: 'Western Asia', p: 1588670, a: 765, m: 'Bahraini dinar (BHD)', l: ['Arabic'] },
  { c: 'BI', n: 'Burundi', k: 'Gitega', r: 'Africa', s: 'Eastern Africa', p: 14047786, a: 27834, m: 'Burundian franc (BIF)', l: ['French', 'Kirundi'] },
  { c: 'BJ', n: 'Benin', k: 'Porto-Novo', r: 'Africa', s: 'Western Africa', p: 14462724, a: 112622, m: 'West African CFA franc (XOF)', l: ['French'] },
  { c: 'BL', n: 'Saint Barthélemy', k: 'Gustavia', r: 'Americas', s: 'Caribbean', a: 21, m: 'Euro (EUR)', l: ['French'] },
  { c: 'BM', n: 'Bermuda', k: 'Hamilton', r: 'Americas', s: 'North America', p: 64636, a: 54, m: 'Bermudian dollar (BMD)', l: ['English'] },
  { c: 'BN', n: 'Brunei', k: 'Bandar Seri Begawan', r: 'Asia', s: 'South-Eastern Asia', p: 462721, a: 5765, m: 'Brunei dollar (BND)', l: ['Malay'] },
  { c: 'BO', n: 'Bolivia', k: 'Sucre', r: 'Americas', s: 'South America', p: 12413315, a: 1098581, m: 'Bolivian boliviano (BOB)', l: ['Aymara', 'Guaraní', 'Quechua'] },
  { c: 'BQ', n: 'Caribbean Netherlands', k: 'Kralendijk', r: 'Americas', s: 'Caribbean', a: 328, m: 'United States dollar (USD)', l: ['English', 'Dutch', 'Papiamento'] },
  { c: 'BR', n: 'Brazil', k: 'Brasília', r: 'Americas', s: 'South America', p: 211998573, a: 8515767, m: 'Brazilian real (BRL)', l: ['Portuguese'] },
  { c: 'BS', n: 'Bahamas', k: 'Nassau', r: 'Americas', s: 'Caribbean', p: 401283, a: 13943, m: 'Bahamian dollar (BSD)', l: ['English'] },
  { c: 'BT', n: 'Bhutan', k: 'Thimphu', r: 'Asia', s: 'Southern Asia', p: 791524, a: 38394, m: 'Bhutanese ngultrum (BTN)', l: ['Dzongkha'] },
  { c: 'BV', n: 'Bouvet Island', r: 'Antarctic', a: 49, l: ['Norwegian'] },
  { c: 'BW', n: 'Botswana', k: 'Gaborone', r: 'Africa', s: 'Southern Africa', p: 2521139, a: 582000, m: 'Botswana pula (BWP)', l: ['English', 'Tswana'] },
  { c: 'BY', n: 'Belarus', k: 'Minsk', r: 'Europe', s: 'Eastern Europe', p: 9132629, a: 207600, m: 'Belarusian ruble (BYN)', l: ['Belarusian', 'Russian'] },
  { c: 'BZ', n: 'Belize', k: 'Belmopan', r: 'Americas', s: 'Central America', p: 417072, a: 22966, m: 'Belize dollar (BZD)', l: ['Belizean Creole', 'English', 'Spanish'] },
  { c: 'CA', n: 'Canada', k: 'Ottawa', r: 'Americas', s: 'North America', p: 41262329, a: 9984670, m: 'Canadian dollar (CAD)', l: ['English', 'French'] },
  { c: 'CC', n: 'Cocos (Keeling) Islands', k: 'West Island', r: 'Oceania', s: 'Australia and New Zealand', a: 14, m: 'Australian dollar (AUD)', l: ['English'] },
  { c: 'CD', n: 'DR Congo', k: 'Kinshasa', r: 'Africa', s: 'Middle Africa', p: 109276265, a: 2344858, m: 'Congolese franc (CDF)', l: ['French', 'Kikongo', 'Lingala'] },
  { c: 'CF', n: 'Central African Republic', k: 'Bangui', r: 'Africa', s: 'Middle Africa', p: 5330690, a: 622984, m: 'Central African CFA franc (XAF)', l: ['French', 'Sango'] },
  { c: 'CG', n: 'Congo', k: 'Brazzaville', r: 'Africa', s: 'Middle Africa', p: 6332961, a: 342000, m: 'Central African CFA franc (XAF)', l: ['French', 'Kikongo', 'Lingala'] },
  { c: 'CH', n: 'Switzerland', k: 'Bern', r: 'Europe', s: 'Western Europe', p: 9005582, a: 41284, m: 'Swiss franc (CHF)', l: ['German', 'French', 'Italian', 'Romansh'] },
  { c: 'CI', n: 'Ivory Coast', k: 'Yamoussoukro', r: 'Africa', s: 'Western Africa', p: 31934230, a: 322463, m: 'West African CFA franc (XOF)', l: ['French'] },
  { c: 'CK', n: 'Cook Islands', k: 'Avarua', r: 'Oceania', s: 'Polynesia', a: 236, m: 'Cook Islands dollar (CKD)', l: ['English', 'Cook Islands Māori'] },
  { c: 'CL', n: 'Chile', k: 'Santiago', r: 'Americas', s: 'South America', p: 19764771, a: 756102, m: 'Chilean peso (CLP)', l: ['Spanish'] },
  { c: 'CM', n: 'Cameroon', k: 'Yaoundé', r: 'Africa', s: 'Middle Africa', p: 29123744, a: 475442, m: 'Central African CFA franc (XAF)', l: ['English', 'French'] },
  { c: 'CN', n: 'China', k: 'Beijing', r: 'Asia', s: 'Eastern Asia', p: 1408975000, a: 9706961, m: 'Chinese yuan (CNY)', l: ['Chinese'] },
  { c: 'CO', n: 'Colombia', k: 'Bogotá', r: 'Americas', s: 'South America', p: 52886363, a: 1141748, m: 'Colombian peso (COP)', l: ['Spanish'] },
  { c: 'CR', n: 'Costa Rica', k: 'San José', r: 'Americas', s: 'Central America', p: 5129910, a: 51100, m: 'Costa Rican colón (CRC)', l: ['Spanish'] },
  { c: 'CU', n: 'Cuba', k: 'Havana', r: 'Americas', s: 'Caribbean', p: 10979783, a: 109884, m: 'Cuban peso (CUP)', l: ['Spanish'] },
  { c: 'CV', n: 'Cape Verde', k: 'Praia', r: 'Africa', s: 'Western Africa', p: 524877, a: 4033, m: 'Cape Verdean escudo (CVE)', l: ['Portuguese'] },
  { c: 'CW', n: 'Curaçao', k: 'Willemstad', r: 'Americas', s: 'Caribbean', p: 155967, a: 444, m: 'Caribbean guilder (XCG)', l: ['English', 'Dutch', 'Papiamento'] },
  { c: 'CX', n: 'Christmas Island', k: 'Flying Fish Cove', r: 'Oceania', s: 'Australia and New Zealand', a: 135, m: 'Australian dollar (AUD)', l: ['English'] },
  { c: 'CY', n: 'Cyprus', k: 'Nicosia', r: 'Europe', s: 'Southern Europe', p: 1358282, a: 9251, m: 'Euro (EUR)', l: ['Greek', 'Turkish'] },
  { c: 'CZ', n: 'Czechia', k: 'Prague', r: 'Europe', s: 'Central Europe', p: 10905028, a: 78865, m: 'Czech koruna (CZK)', l: ['Czech', 'Slovak'] },
  { c: 'DE', n: 'Germany', k: 'Berlin', r: 'Europe', s: 'Western Europe', p: 83516593, a: 357114, m: 'Euro (EUR)', l: ['German'] },
  { c: 'DJ', n: 'Djibouti', k: 'Djibouti', r: 'Africa', s: 'Eastern Africa', p: 1168722, a: 23200, m: 'Djiboutian franc (DJF)', l: ['Arabic', 'French'] },
  { c: 'DK', n: 'Denmark', k: 'Copenhagen', r: 'Europe', s: 'Northern Europe', p: 5976992, a: 43094, m: 'Danish krone (DKK)', l: ['Danish'] },
  { c: 'DM', n: 'Dominica', k: 'Roseau', r: 'Americas', s: 'Caribbean', p: 66205, a: 751, m: 'Eastern Caribbean dollar (XCD)', l: ['English'] },
  { c: 'DO', n: 'Dominican Republic', k: 'Santo Domingo', r: 'Americas', s: 'Caribbean', p: 11427557, a: 48671, m: 'Dominican peso (DOP)', l: ['Spanish'] },
  { c: 'DZ', n: 'Algeria', k: 'Algiers', r: 'Africa', s: 'Northern Africa', p: 46814308, a: 2381741, m: 'Algerian dinar (DZD)', l: ['Arabic'] },
  { c: 'EC', n: 'Ecuador', k: 'Quito', r: 'Americas', s: 'South America', p: 18135478, a: 276841, m: 'United States dollar (USD)', l: ['Spanish'] },
  { c: 'EE', n: 'Estonia', k: 'Tallinn', r: 'Europe', s: 'Northern Europe', p: 1372341, a: 45227, m: 'Euro (EUR)', l: ['Estonian'] },
  { c: 'EG', n: 'Egypt', k: 'Cairo', r: 'Africa', s: 'Northern Africa', p: 116538258, a: 1002450, m: 'Egyptian pound (EGP)', l: ['Arabic'] },
  { c: 'EH', n: 'Western Sahara', k: 'El Aaiún', r: 'Africa', s: 'Northern Africa', a: 266000, m: 'Algerian dinar (DZD)', l: ['Berber', 'Hassaniya', 'Spanish'] },
  { c: 'ER', n: 'Eritrea', k: 'Asmara', r: 'Africa', s: 'Eastern Africa', p: 3535603, a: 117600, m: 'Eritrean nakfa (ERN)', l: ['Arabic', 'English', 'Tigrinya'] },
  { c: 'ES', n: 'Spain', k: 'Madrid', r: 'Europe', s: 'Southern Europe', p: 48848840, a: 505992, m: 'Euro (EUR)', l: ['Spanish'] },
  { c: 'ET', n: 'Ethiopia', k: 'Addis Ababa', r: 'Africa', s: 'Eastern Africa', p: 132059767, a: 1104300, m: 'Ethiopian birr (ETB)', l: ['Amharic'] },
  { c: 'FI', n: 'Finland', k: 'Helsinki', r: 'Europe', s: 'Northern Europe', p: 5619911, a: 338424, m: 'Euro (EUR)', l: ['Finnish', 'Swedish'] },
  { c: 'FJ', n: 'Fiji', k: 'Suva', r: 'Oceania', s: 'Melanesia', p: 928784, a: 18272, m: 'Fijian dollar (FJD)', l: ['English', 'Fijian', 'Fiji Hindi'] },
  { c: 'FK', n: 'Falkland Islands', k: 'Stanley', r: 'Americas', s: 'South America', a: 12173, m: 'Falkland Islands pound (FKP)', l: ['English'] },
  { c: 'FM', n: 'Micronesia', k: 'Palikir', r: 'Oceania', s: 'Micronesia', p: 113160, a: 702, l: ['English'] },
  { c: 'FO', n: 'Faroe Islands', k: 'Tórshavn', r: 'Europe', s: 'Northern Europe', p: 54640, a: 1393, m: 'Danish krone (DKK)', l: ['Danish', 'Faroese'] },
  { c: 'FR', n: 'France', k: 'Paris', r: 'Europe', s: 'Western Europe', p: 68551653, a: 551695, m: 'Euro (EUR)', l: ['French'] },
  { c: 'GA', n: 'Gabon', k: 'Libreville', r: 'Africa', s: 'Middle Africa', p: 2538952, a: 267668, m: 'Central African CFA franc (XAF)', l: ['French'] },
  { c: 'GB', n: 'United Kingdom', k: 'London', r: 'Europe', s: 'Northern Europe', p: 69281000, a: 242900, m: 'British pound (GBP)', l: ['English'] },
  { c: 'GD', n: 'Grenada', k: 'St. George\'s', r: 'Americas', s: 'Caribbean', p: 117207, a: 344, m: 'Eastern Caribbean dollar (XCD)', l: ['English'] },
  { c: 'GE', n: 'Georgia', k: 'Tbilisi', r: 'Asia', s: 'Western Asia', p: 3812518, a: 69700, m: 'lari (GEL)', l: ['Georgian'] },
  { c: 'GF', n: 'French Guiana', k: 'Cayenne', r: 'Americas', s: 'South America', a: 83534, m: 'Euro (EUR)', l: ['French'] },
  { c: 'GG', n: 'Guernsey', k: 'St. Peter Port', r: 'Europe', s: 'Northern Europe', a: 78, m: 'British pound (GBP)', l: ['English', 'French', 'Guernésiais'] },
  { c: 'GH', n: 'Ghana', k: 'Accra', r: 'Africa', s: 'Western Africa', p: 34427414, a: 238533, m: 'Ghanaian cedi (GHS)', l: ['English'] },
  { c: 'GI', n: 'Gibraltar', k: 'Gibraltar', r: 'Europe', s: 'Southern Europe', p: 39329, a: 6, m: 'Gibraltar pound (GIP)', l: ['English'] },
  { c: 'GL', n: 'Greenland', k: 'Nuuk', r: 'Americas', s: 'North America', p: 56836, a: 2166086, m: 'krone (DKK)', l: ['Greenlandic'] },
  { c: 'GM', n: 'Gambia', k: 'Banjul', r: 'Africa', s: 'Western Africa', p: 2759988, a: 10689, m: 'dalasi (GMD)', l: ['English'] },
  { c: 'GN', n: 'Guinea', k: 'Conakry', r: 'Africa', s: 'Western Africa', p: 14754785, a: 245857, m: 'Guinean franc (GNF)', l: ['French'] },
  { c: 'GP', n: 'Guadeloupe', k: 'Basse-Terre', r: 'Americas', s: 'Caribbean', a: 1628, m: 'Euro (EUR)', l: ['French'] },
  { c: 'GQ', n: 'Equatorial Guinea', k: 'Ciudad de la Paz', r: 'Africa', s: 'Middle Africa', p: 1892516, a: 28051, m: 'Central African CFA franc (XAF)', l: ['French', 'Portuguese', 'Spanish'] },
  { c: 'GR', n: 'Greece', k: 'Athens', r: 'Europe', s: 'Southern Europe', p: 10405134, a: 131990, m: 'Euro (EUR)', l: ['Greek'] },
  { c: 'GS', n: 'South Georgia', k: 'King Edward Point', r: 'Antarctic', a: 3903, m: 'Saint Helena pound (SHP)', l: ['English'] },
  { c: 'GT', n: 'Guatemala', k: 'Guatemala City', r: 'Americas', s: 'Central America', p: 18406359, a: 108889, m: 'Guatemalan quetzal (GTQ)', l: ['Spanish'] },
  { c: 'GU', n: 'Guam', k: 'Hagåtña', r: 'Oceania', s: 'Micronesia', p: 167777, a: 549, m: 'United States dollar (USD)', l: ['Chamorro', 'English', 'Spanish'] },
  { c: 'GW', n: 'Guinea-Bissau', k: 'Bissau', r: 'Africa', s: 'Western Africa', p: 2201352, a: 36125, m: 'West African CFA franc (XOF)', l: ['Portuguese', 'Upper Guinea Creole'] },
  { c: 'GY', n: 'Guyana', k: 'Georgetown', r: 'Americas', s: 'South America', p: 831087, a: 214969, m: 'Guyanese dollar (GYD)', l: ['English'] },
  { c: 'HK', n: 'Hong Kong', k: 'City of Victoria', r: 'Asia', s: 'Eastern Asia', p: 7524100, a: 1104, m: 'Hong Kong dollar (HKD)', l: ['English', 'Chinese'] },
  { c: 'HM', n: 'Heard Island and McDonald Islands', r: 'Antarctic', a: 412, l: ['English'] },
  { c: 'HN', n: 'Honduras', k: 'Tegucigalpa', r: 'Americas', s: 'Central America', p: 10825703, a: 112492, m: 'Honduran lempira (HNL)', l: ['Spanish'] },
  { c: 'HR', n: 'Croatia', k: 'Zagreb', r: 'Europe', s: 'Southeast Europe', p: 3866200, a: 56594, m: 'Euro (EUR)', l: ['Croatian'] },
  { c: 'HT', n: 'Haiti', k: 'Port-au-Prince', r: 'Americas', s: 'Caribbean', p: 11772557, a: 27750, m: 'Haitian gourde (HTG)', l: ['French', 'Haitian Creole'] },
  { c: 'HU', n: 'Hungary', k: 'Budapest', r: 'Europe', s: 'Central Europe', p: 9562065, a: 93028, m: 'Hungarian forint (HUF)', l: ['Hungarian'] },
  { c: 'ID', n: 'Indonesia', k: 'Jakarta', r: 'Asia', s: 'South-Eastern Asia', p: 283487931, a: 1904569, m: 'Indonesian rupiah (IDR)', l: ['Indonesian'] },
  { c: 'IE', n: 'Ireland', k: 'Dublin', r: 'Europe', s: 'Northern Europe', p: 5395790, a: 70273, m: 'Euro (EUR)', l: ['English', 'Irish'] },
  { c: 'IL', n: 'Israel', k: 'Jerusalem', r: 'Asia', s: 'Western Asia', p: 10002200, a: 20770, m: 'Israeli new shekel (ILS)', l: ['Arabic', 'Hebrew'] },
  { c: 'IM', n: 'Isle of Man', k: 'Douglas', r: 'Europe', s: 'Northern Europe', p: 84160, a: 572, m: 'British pound (GBP)', l: ['English', 'Manx'] },
  { c: 'IN', n: 'India', k: 'New Delhi', r: 'Asia', s: 'Southern Asia', p: 1450935791, a: 3287590, m: 'Indian rupee (INR)', l: ['English', 'Hindi', 'Tamil'] },
  { c: 'IO', n: 'British Indian Ocean Territory', k: 'Diego Garcia', r: 'Africa', s: 'Eastern Africa', a: 60, m: 'United States dollar (USD)', l: ['English'] },
  { c: 'IQ', n: 'Iraq', k: 'Baghdad', r: 'Asia', s: 'Western Asia', p: 46042015, a: 438317, m: 'Iraqi dinar (IQD)', l: ['Arabic', 'Aramaic', 'Sorani'] },
  { c: 'IR', n: 'Iran', k: 'Tehran', r: 'Asia', s: 'Southern Asia', p: 91567738, a: 1648195, m: 'Iranian rial (IRR)', l: ['Persian (Farsi)'] },
  { c: 'IS', n: 'Iceland', k: 'Reykjavik', r: 'Europe', s: 'Northern Europe', p: 386506, a: 103000, m: 'Icelandic króna (ISK)', l: ['Icelandic'] },
  { c: 'IT', n: 'Italy', k: 'Rome', r: 'Europe', s: 'Southern Europe', p: 58952704, a: 301336, m: 'Euro (EUR)', l: ['Italian'] },
  { c: 'JE', n: 'Jersey', k: 'Saint Helier', r: 'Europe', s: 'Northern Europe', a: 116, m: 'British pound (GBP)', l: ['English', 'French', 'Jèrriais'] },
  { c: 'JM', n: 'Jamaica', k: 'Kingston', r: 'Americas', s: 'Caribbean', p: 2839175, a: 10991, m: 'Jamaican dollar (JMD)', l: ['English', 'Jamaican Patois'] },
  { c: 'JO', n: 'Jordan', k: 'Amman', r: 'Asia', s: 'Western Asia', p: 11552876, a: 89342, m: 'Jordanian dinar (JOD)', l: ['Arabic'] },
  { c: 'JP', n: 'Japan', k: 'Tokyo', r: 'Asia', s: 'Eastern Asia', p: 123975371, a: 377930, m: 'Japanese yen (JPY)', l: ['Japanese'] },
  { c: 'KE', n: 'Kenya', k: 'Nairobi', r: 'Africa', s: 'Eastern Africa', p: 56432944, a: 580367, m: 'Kenyan shilling (KES)', l: ['English', 'Swahili'] },
  { c: 'KG', n: 'Kyrgyzstan', k: 'Bishkek', r: 'Asia', s: 'Central Asia', p: 7221868, a: 199951, m: 'Kyrgyzstani som (KGS)', l: ['Kyrgyz', 'Russian'] },
  { c: 'KH', n: 'Cambodia', k: 'Phnom Penh', r: 'Asia', s: 'South-Eastern Asia', p: 17638801, a: 181035, m: 'Cambodian riel (KHR)', l: ['Khmer'] },
  { c: 'KI', n: 'Kiribati', k: 'South Tarawa', r: 'Oceania', s: 'Micronesia', p: 134518, a: 811, m: 'Australian dollar (AUD)', l: ['English', 'Gilbertese'] },
  { c: 'KM', n: 'Comoros', k: 'Moroni', r: 'Africa', s: 'Eastern Africa', p: 866628, a: 1862, m: 'Comorian franc (KMF)', l: ['Arabic', 'French', 'Comorian'] },
  { c: 'KN', n: 'Saint Kitts and Nevis', k: 'Basseterre', r: 'Americas', s: 'Caribbean', p: 46843, a: 261, m: 'Eastern Caribbean dollar (XCD)', l: ['English'] },
  { c: 'KP', n: 'North Korea', k: 'Pyongyang', r: 'Asia', s: 'Eastern Asia', p: 26498823, a: 120538, m: 'North Korean won (KPW)', l: ['Korean'] },
  { c: 'KR', n: 'South Korea', k: 'Seoul', r: 'Asia', s: 'Eastern Asia', p: 51751065, a: 100210, m: 'South Korean won (KRW)', l: ['Korean'] },
  { c: 'KW', n: 'Kuwait', k: 'Kuwait City', r: 'Asia', s: 'Western Asia', p: 4897263, a: 17818, m: 'Kuwaiti dinar (KWD)', l: ['Arabic'] },
  { c: 'KY', n: 'Cayman Islands', k: 'George Town', r: 'Americas', s: 'Caribbean', p: 74457, a: 264, m: 'Cayman Islands dollar (KYD)', l: ['English'] },
  { c: 'KZ', n: 'Kazakhstan', k: 'Astana', r: 'Asia', s: 'Central Asia', p: 20592571, a: 2724900, m: 'Kazakhstani tenge (KZT)', l: ['Kazakh', 'Russian'] },
  { c: 'LA', n: 'Laos', k: 'Vientiane', r: 'Asia', s: 'South-Eastern Asia', p: 7769819, a: 236800, m: 'Lao kip (LAK)', l: ['Lao'] },
  { c: 'LB', n: 'Lebanon', k: 'Beirut', r: 'Asia', s: 'Western Asia', p: 5805962, a: 10452, m: 'Lebanese pound (LBP)', l: ['Arabic', 'French'] },
  { c: 'LC', n: 'Saint Lucia', k: 'Castries', r: 'Americas', s: 'Caribbean', p: 179744, a: 616, m: 'Eastern Caribbean dollar (XCD)', l: ['English'] },
  { c: 'LI', n: 'Liechtenstein', k: 'Vaduz', r: 'Europe', s: 'Western Europe', p: 40450, a: 160, m: 'Swiss franc (CHF)', l: ['German'] },
  { c: 'LK', n: 'Sri Lanka', k: 'Colombo', r: 'Asia', s: 'Southern Asia', p: 21916000, a: 65610, m: 'Sri Lankan rupee (LKR)', l: ['Sinhala', 'Tamil'] },
  { c: 'LR', n: 'Liberia', k: 'Monrovia', r: 'Africa', s: 'Western Africa', p: 5612817, a: 111369, m: 'Liberian dollar (LRD)', l: ['English'] },
  { c: 'LS', n: 'Lesotho', k: 'Maseru', r: 'Africa', s: 'Southern Africa', p: 2337423, a: 30355, m: 'Lesotho loti (LSL)', l: ['English', 'Sotho'] },
  { c: 'LT', n: 'Lithuania', k: 'Vilnius', r: 'Europe', s: 'Northern Europe', p: 2888278, a: 65300, m: 'Euro (EUR)', l: ['Lithuanian'] },
  { c: 'LU', n: 'Luxembourg', k: 'Luxembourg', r: 'Europe', s: 'Western Europe', p: 677012, a: 2586, m: 'Euro (EUR)', l: ['German', 'French', 'Luxembourgish'] },
  { c: 'LV', n: 'Latvia', k: 'Riga', r: 'Europe', s: 'Northern Europe', p: 1866124, a: 64559, m: 'Euro (EUR)', l: ['Latvian'] },
  { c: 'LY', n: 'Libya', k: 'Tripoli', r: 'Africa', s: 'Northern Africa', p: 7381023, a: 1759540, m: 'Libyan dinar (LYD)', l: ['Arabic'] },
  { c: 'MA', n: 'Morocco', k: 'Rabat', r: 'Africa', s: 'Northern Africa', p: 38081173, a: 446550, m: 'Moroccan dirham (MAD)', l: ['Arabic', 'Berber'] },
  { c: 'MC', n: 'Monaco', k: 'Monaco', r: 'Europe', s: 'Western Europe', p: 38631, a: 2.02, m: 'Euro (EUR)', l: ['French'] },
  { c: 'MD', n: 'Moldova', k: 'Chișinău', r: 'Europe', s: 'Eastern Europe', p: 2402306, a: 33846, m: 'Moldovan leu (MDL)', l: ['Moldavian'] },
  { c: 'ME', n: 'Montenegro', k: 'Podgorica', r: 'Europe', s: 'Southeast Europe', p: 623525, a: 13812, m: 'Euro (EUR)', l: ['Montenegrin'] },
  { c: 'MF', n: 'Saint Martin', k: 'Marigot', r: 'Americas', s: 'Caribbean', p: 26129, a: 53, m: 'Euro (EUR)', l: ['French'] },
  { c: 'MG', n: 'Madagascar', k: 'Antananarivo', r: 'Africa', s: 'Eastern Africa', p: 31964956, a: 587041, m: 'Malagasy ariary (MGA)', l: ['French', 'Malagasy'] },
  { c: 'MH', n: 'Marshall Islands', k: 'Majuro', r: 'Oceania', s: 'Micronesia', p: 37548, a: 181, m: 'United States dollar (USD)', l: ['English', 'Marshallese'] },
  { c: 'MK', n: 'North Macedonia', k: 'Skopje', r: 'Europe', s: 'Southeast Europe', p: 1824359, a: 25713, m: 'denar (MKD)', l: ['Macedonian'] },
  { c: 'ML', n: 'Mali', k: 'Bamako', r: 'Africa', s: 'Western Africa', p: 24478595, a: 1240192, m: 'West African CFA franc (XOF)', l: ['French'] },
  { c: 'MM', n: 'Myanmar', k: 'Naypyidaw', r: 'Asia', s: 'South-Eastern Asia', p: 54500091, a: 676578, m: 'Burmese kyat (MMK)', l: ['Burmese'] },
  { c: 'MN', n: 'Mongolia', k: 'Ulan Bator', r: 'Asia', s: 'Eastern Asia', p: 3524788, a: 1564110, m: 'Mongolian tögrög (MNT)', l: ['Mongolian'] },
  { c: 'MO', n: 'Macau', r: 'Asia', s: 'Eastern Asia', p: 687000, a: 30, m: 'Macanese pataca (MOP)', l: ['Portuguese', 'Chinese'] },
  { c: 'MP', n: 'Northern Mariana Islands', k: 'Saipan', r: 'Oceania', s: 'Micronesia', p: 44278, a: 464, m: 'United States dollar (USD)', l: ['Carolinian', 'Chamorro', 'English'] },
  { c: 'MQ', n: 'Martinique', k: 'Fort-de-France', r: 'Americas', s: 'Caribbean', a: 1128, m: 'Euro (EUR)', l: ['French'] },
  { c: 'MR', n: 'Mauritania', k: 'Nouakchott', r: 'Africa', s: 'Western Africa', p: 5169395, a: 1030700, m: 'Mauritanian ouguiya (MRU)', l: ['Arabic'] },
  { c: 'MS', n: 'Montserrat', k: 'Plymouth', r: 'Americas', s: 'Caribbean', a: 102, m: 'Eastern Caribbean dollar (XCD)', l: ['English'] },
  { c: 'MT', n: 'Malta', k: 'Valletta', r: 'Europe', s: 'Southern Europe', p: 568847, a: 316, m: 'Euro (EUR)', l: ['English', 'Maltese'] },
  { c: 'MU', n: 'Mauritius', k: 'Port Louis', r: 'Africa', s: 'Eastern Africa', p: 1245779, a: 2040, m: 'Mauritian rupee (MUR)', l: ['English', 'French', 'Mauritian Creole'] },
  { c: 'MV', n: 'Maldives', k: 'Malé', r: 'Asia', s: 'Southern Asia', p: 527799, a: 300, m: 'Maldivian rufiyaa (MVR)', l: ['Maldivian'] },
  { c: 'MW', n: 'Malawi', k: 'Lilongwe', r: 'Africa', s: 'Eastern Africa', p: 21655286, a: 118484, m: 'Malawian kwacha (MWK)', l: ['English', 'Chewa'] },
  { c: 'MX', n: 'Mexico', k: 'Mexico City', r: 'Americas', s: 'North America', p: 130861007, a: 1964375, m: 'Mexican peso (MXN)', l: ['Spanish'] },
  { c: 'MY', n: 'Malaysia', k: 'Kuala Lumpur', r: 'Asia', s: 'South-Eastern Asia', p: 35557673, a: 330803, m: 'Malaysian ringgit (MYR)', l: ['English', 'Malay'] },
  { c: 'MZ', n: 'Mozambique', k: 'Maputo', r: 'Africa', s: 'Eastern Africa', p: 34631766, a: 801590, m: 'Mozambican metical (MZN)', l: ['Portuguese'] },
  { c: 'NA', n: 'Namibia', k: 'Windhoek', r: 'Africa', s: 'Southern Africa', p: 3030131, a: 825615, m: 'Namibian dollar (NAD)', l: ['Afrikaans', 'German', 'English'] },
  { c: 'NC', n: 'New Caledonia', k: 'Nouméa', r: 'Oceania', s: 'Melanesia', p: 292639, a: 18575, m: 'CFP franc (XPF)', l: ['French'] },
  { c: 'NE', n: 'Niger', k: 'Niamey', r: 'Africa', s: 'Western Africa', p: 27032412, a: 1267000, m: 'West African CFA franc (XOF)', l: ['French'] },
  { c: 'NF', n: 'Norfolk Island', k: 'Kingston', r: 'Oceania', s: 'Australia and New Zealand', a: 36, m: 'Australian dollar (AUD)', l: ['English', 'Norfuk'] },
  { c: 'NG', n: 'Nigeria', k: 'Abuja', r: 'Africa', s: 'Western Africa', p: 232679478, a: 923768, m: 'Nigerian naira (NGN)', l: ['English'] },
  { c: 'NI', n: 'Nicaragua', k: 'Managua', r: 'Americas', s: 'Central America', p: 6916140, a: 130373, m: 'Nicaraguan córdoba (NIO)', l: ['Spanish'] },
  { c: 'NL', n: 'Netherlands', k: 'Amsterdam', r: 'Europe', s: 'Western Europe', p: 17993485, a: 41850, m: 'Euro (EUR)', l: ['Dutch'] },
  { c: 'NO', n: 'Norway', k: 'Oslo', r: 'Europe', s: 'Northern Europe', p: 5572279, a: 323802, m: 'Norwegian krone (NOK)', l: ['Norwegian', 'Sami'] },
  { c: 'NP', n: 'Nepal', k: 'Kathmandu', r: 'Asia', s: 'Southern Asia', p: 29651054, a: 147181, m: 'Nepalese rupee (NPR)', l: ['Nepali'] },
  { c: 'NR', n: 'Nauru', k: 'Yaren', r: 'Oceania', s: 'Micronesia', p: 11947, a: 21, m: 'Australian dollar (AUD)', l: ['English', 'Nauru'] },
  { c: 'NU', n: 'Niue', k: 'Alofi', r: 'Oceania', s: 'Polynesia', a: 260, m: 'New Zealand dollar (NZD)', l: ['English', 'Niuean'] },
  { c: 'NZ', n: 'New Zealand', k: 'Wellington', r: 'Oceania', s: 'Australia and New Zealand', p: 5290000, a: 270467, m: 'New Zealand dollar (NZD)', l: ['English', 'Māori', 'New Zealand Sign Language'] },
  { c: 'OM', n: 'Oman', k: 'Muscat', r: 'Asia', s: 'Western Asia', p: 5281538, a: 309500, m: 'Omani rial (OMR)', l: ['Arabic'] },
  { c: 'PA', n: 'Panama', k: 'Panama City', r: 'Americas', s: 'Central America', p: 4515577, a: 75417, m: 'Panamanian balboa (PAB)', l: ['Spanish'] },
  { c: 'PE', n: 'Peru', k: 'Lima', r: 'Americas', s: 'South America', p: 34217848, a: 1285216, m: 'Peruvian sol (PEN)', l: ['Aymara', 'Quechua', 'Spanish'] },
  { c: 'PF', n: 'French Polynesia', k: 'Papeetē', r: 'Oceania', s: 'Polynesia', p: 281807, a: 4167, m: 'CFP franc (XPF)', l: ['French'] },
  { c: 'PG', n: 'Papua New Guinea', k: 'Port Moresby', r: 'Oceania', s: 'Melanesia', p: 10576502, a: 462840, m: 'Papua New Guinean kina (PGK)', l: ['English', 'Hiri Motu', 'Tok Pisin'] },
  { c: 'PH', n: 'Philippines', k: 'Manila', r: 'Asia', s: 'South-Eastern Asia', p: 115843670, a: 342353, m: 'Philippine peso (PHP)', l: ['English', 'Filipino'] },
  { c: 'PK', n: 'Pakistan', k: 'Islamabad', r: 'Asia', s: 'Southern Asia', p: 251269164, a: 881912, m: 'Pakistani rupee (PKR)', l: ['English', 'Urdu'] },
  { c: 'PL', n: 'Poland', k: 'Warsaw', r: 'Europe', s: 'Central Europe', p: 36559233, a: 312679, m: 'Polish złoty (PLN)', l: ['Polish'] },
  { c: 'PM', n: 'Saint Pierre and Miquelon', k: 'Saint-Pierre', r: 'Americas', s: 'North America', a: 242, m: 'Euro (EUR)', l: ['French'] },
  { c: 'PN', n: 'Pitcairn Islands', k: 'Adamstown', r: 'Oceania', s: 'Polynesia', a: 47, m: 'New Zealand dollar (NZD)', l: ['English'] },
  { c: 'PR', n: 'Puerto Rico', k: 'San Juan', r: 'Americas', s: 'Caribbean', p: 3202521, a: 8870, m: 'United States dollar (USD)', l: ['English', 'Spanish'] },
  { c: 'PS', n: 'Palestine', k: 'Ramallah', r: 'Asia', s: 'Western Asia', p: 5289152, a: 6220, m: 'Israeli new shekel (ILS)', l: ['Arabic'] },
  { c: 'PT', n: 'Portugal', k: 'Lisbon', r: 'Europe', s: 'Southern Europe', p: 10694681, a: 92090, m: 'Euro (EUR)', l: ['Portuguese'] },
  { c: 'PW', n: 'Palau', k: 'Ngerulmud', r: 'Oceania', s: 'Micronesia', p: 17695, a: 459, m: 'United States dollar (USD)', l: ['English', 'Palauan'] },
  { c: 'PY', n: 'Paraguay', k: 'Asunción', r: 'Americas', s: 'South America', p: 6929153, a: 406752, m: 'Paraguayan guaraní (PYG)', l: ['Guaraní', 'Spanish'] },
  { c: 'QA', n: 'Qatar', k: 'Doha', r: 'Asia', s: 'Western Asia', p: 2857822, a: 11586, m: 'Qatari riyal (QAR)', l: ['Arabic'] },
  { c: 'RE', n: 'Réunion', k: 'Saint-Denis', r: 'Africa', s: 'Eastern Africa', a: 2511, m: 'Euro (EUR)', l: ['French'] },
  { c: 'RO', n: 'Romania', k: 'Bucharest', r: 'Europe', s: 'Southeast Europe', p: 19051804, a: 238391, m: 'Romanian leu (RON)', l: ['Romanian'] },
  { c: 'RS', n: 'Serbia', k: 'Belgrade', r: 'Europe', s: 'Southeast Europe', p: 6586476, a: 88361, m: 'Serbian dinar (RSD)', l: ['Serbian'] },
  { c: 'RU', n: 'Russia', k: 'Moscow', r: 'Europe', s: 'Eastern Europe', p: 143669648, a: 17098242, m: 'Russian ruble (RUB)', l: ['Russian'] },
  { c: 'RW', n: 'Rwanda', k: 'Kigali', r: 'Africa', s: 'Eastern Africa', p: 14256567, a: 26338, m: 'Rwandan franc (RWF)', l: ['English', 'French', 'Kinyarwanda'] },
  { c: 'SA', n: 'Saudi Arabia', k: 'Riyadh', r: 'Asia', s: 'Western Asia', p: 35300280, a: 2149690, m: 'Saudi riyal (SAR)', l: ['Arabic'] },
  { c: 'SB', n: 'Solomon Islands', k: 'Honiara', r: 'Oceania', s: 'Melanesia', p: 819198, a: 28896, m: 'Solomon Islands dollar (SBD)', l: ['English'] },
  { c: 'SC', n: 'Seychelles', k: 'Victoria', r: 'Africa', s: 'Eastern Africa', p: 121354, a: 452, m: 'Seychellois rupee (SCR)', l: ['Seychellois Creole', 'English', 'French'] },
  { c: 'SD', n: 'Sudan', k: 'Khartoum', r: 'Africa', s: 'Northern Africa', p: 50448963, a: 1886068, m: 'Sudanese pound (SDG)', l: ['Arabic', 'English'] },
  { c: 'SE', n: 'Sweden', k: 'Stockholm', r: 'Europe', s: 'Northern Europe', p: 10569709, a: 450295, m: 'Swedish krona (SEK)', l: ['Swedish'] },
  { c: 'SG', n: 'Singapore', k: 'Singapore', r: 'Asia', s: 'South-Eastern Asia', p: 6036860, a: 710, m: 'Singapore dollar (SGD)', l: ['English', 'Malay', 'Tamil'] },
  { c: 'SH', n: 'Saint Helena, Ascension and Tristan da Cunha', k: 'Jamestown', r: 'Africa', s: 'Western Africa', a: 394, m: 'Pound sterling (GBP)', l: ['English'] },
  { c: 'SI', n: 'Slovenia', k: 'Ljubljana', r: 'Europe', s: 'Central Europe', p: 2127400, a: 20273, m: 'Euro (EUR)', l: ['Slovene'] },
  { c: 'SJ', n: 'Svalbard and Jan Mayen', k: 'Longyearbyen', r: 'Europe', s: 'Northern Europe', m: 'krone (NOK)', l: ['Norwegian'] },
  { c: 'SK', n: 'Slovakia', k: 'Bratislava', r: 'Europe', s: 'Central Europe', p: 5422069, a: 49037, m: 'Euro (EUR)', l: ['Slovak'] },
  { c: 'SL', n: 'Sierra Leone', k: 'Freetown', r: 'Africa', s: 'Western Africa', p: 8642022, a: 71740, m: 'Sierra Leonean leone (SLE)', l: ['English'] },
  { c: 'SM', n: 'San Marino', k: 'City of San Marino', r: 'Europe', s: 'Southern Europe', p: 33977, a: 61, m: 'Euro (EUR)', l: ['Italian'] },
  { c: 'SN', n: 'Senegal', k: 'Dakar', r: 'Africa', s: 'Western Africa', p: 18501984, a: 196722, m: 'West African CFA franc (XOF)', l: ['French'] },
  { c: 'SO', n: 'Somalia', k: 'Mogadishu', r: 'Africa', s: 'Eastern Africa', p: 19009151, a: 637657, m: 'Somali shilling (SOS)', l: ['Arabic', 'Somali'] },
  { c: 'SR', n: 'Suriname', k: 'Paramaribo', r: 'Americas', s: 'South America', p: 634431, a: 163820, m: 'Surinamese dollar (SRD)', l: ['Dutch'] },
  { c: 'SS', n: 'South Sudan', k: 'Juba', r: 'Africa', s: 'Middle Africa', p: 11943408, a: 619745, m: 'South Sudanese pound (SSP)', l: ['English'] },
  { c: 'ST', n: 'São Tomé and Príncipe', k: 'São Tomé', r: 'Africa', s: 'Middle Africa', p: 235536, a: 964, m: 'São Tomé and Príncipe dobra (STN)', l: ['Portuguese'] },
  { c: 'SV', n: 'El Salvador', k: 'San Salvador', r: 'Americas', s: 'Central America', p: 6338193, a: 21041, m: 'United States dollar (USD)', l: ['Spanish'] },
  { c: 'SX', n: 'Sint Maarten', k: 'Philipsburg', r: 'Americas', s: 'Caribbean', p: 43350, a: 34, m: 'Caribbean guilder (XCG)', l: ['English', 'French', 'Dutch'] },
  { c: 'SY', n: 'Syria', k: 'Damascus', r: 'Asia', s: 'Western Asia', p: 24672760, a: 185180, m: 'Syrian pound (SYP)', l: ['Arabic'] },
  { c: 'SZ', n: 'Eswatini', k: 'Lobamba', r: 'Africa', s: 'Southern Africa', p: 1242822, a: 17364, m: 'Swazi lilangeni (SZL)', l: ['English', 'Swazi'] },
  { c: 'TC', n: 'Turks and Caicos Islands', k: 'Cockburn Town', r: 'Americas', s: 'Caribbean', p: 46535, a: 948, m: 'United States dollar (USD)', l: ['English'] },
  { c: 'TD', n: 'Chad', k: 'N\'Djamena', r: 'Africa', s: 'Middle Africa', p: 20299123, a: 1284000, m: 'Central African CFA franc (XAF)', l: ['Arabic', 'French'] },
  { c: 'TF', n: 'French Southern and Antarctic Lands', k: 'Port-aux-Français', r: 'Antarctic', a: 7747, m: 'Euro (EUR)', l: ['French'] },
  { c: 'TG', n: 'Togo', k: 'Lomé', r: 'Africa', s: 'Western Africa', p: 8406558, a: 56785, m: 'West African CFA franc (XOF)', l: ['French'] },
  { c: 'TH', n: 'Thailand', k: 'Bangkok', r: 'Asia', s: 'South-Eastern Asia', p: 71668011, a: 513120, m: 'Thai baht (THB)', l: ['Thai'] },
  { c: 'TJ', n: 'Tajikistan', k: 'Dushanbe', r: 'Asia', s: 'Central Asia', p: 10590927, a: 143100, m: 'Tajikistani somoni (TJS)', l: ['Russian', 'Tajik'] },
  { c: 'TK', n: 'Tokelau', k: 'Fakaofo', r: 'Oceania', s: 'Polynesia', a: 12, m: 'New Zealand dollar (NZD)', l: ['English', 'Samoan', 'Tokelauan'] },
  { c: 'TL', n: 'Timor-Leste', k: 'Dili', r: 'Asia', s: 'South-Eastern Asia', p: 1400638, a: 14874, m: 'United States dollar (USD)', l: ['Portuguese', 'Tetum'] },
  { c: 'TM', n: 'Turkmenistan', k: 'Ashgabat', r: 'Asia', s: 'Central Asia', p: 7494498, a: 488100, m: 'Turkmenistan manat (TMT)', l: ['Russian', 'Turkmen'] },
  { c: 'TN', n: 'Tunisia', k: 'Tunis', r: 'Africa', s: 'Northern Africa', p: 12277109, a: 163610, m: 'Tunisian dinar (TND)', l: ['Arabic'] },
  { c: 'TO', n: 'Tonga', k: 'Nuku\'alofa', r: 'Oceania', s: 'Polynesia', p: 104175, a: 747, m: 'Tongan paʻanga (TOP)', l: ['English', 'Tongan'] },
  { c: 'TR', n: 'Türkiye', k: 'Ankara', r: 'Asia', s: 'Western Asia', p: 85518661, a: 783562, m: 'Turkish lira (TRY)', l: ['Turkish'] },
  { c: 'TT', n: 'Trinidad and Tobago', k: 'Port of Spain', r: 'Americas', s: 'Caribbean', p: 1368333, a: 5130, m: 'Trinidad and Tobago dollar (TTD)', l: ['English'] },
  { c: 'TV', n: 'Tuvalu', k: 'Funafuti', r: 'Oceania', s: 'Polynesia', p: 9646, a: 26, m: 'Australian dollar (AUD)', l: ['English', 'Tuvaluan'] },
  { c: 'TW', n: 'Taiwan', k: 'Taipei', r: 'Asia', s: 'Eastern Asia', a: 36193, m: 'New Taiwan dollar (TWD)', l: ['Chinese'] },
  { c: 'TZ', n: 'Tanzania', k: 'Dodoma', r: 'Africa', s: 'Eastern Africa', p: 68560157, a: 945087, m: 'Tanzanian shilling (TZS)', l: ['English', 'Swahili'] },
  { c: 'UA', n: 'Ukraine', k: 'Kyiv', r: 'Europe', s: 'Eastern Europe', p: 37860221, a: 603500, m: 'Ukrainian hryvnia (UAH)', l: ['Ukrainian'] },
  { c: 'UG', n: 'Uganda', k: 'Kampala', r: 'Africa', s: 'Eastern Africa', p: 50015092, a: 241550, m: 'Ugandan shilling (UGX)', l: ['English', 'Swahili'] },
  { c: 'UM', n: 'United States Minor Outlying Islands', r: 'Americas', s: 'North America', a: 34, m: 'United States dollar (USD)', l: ['English'] },
  { c: 'US', n: 'United States', k: 'Washington D.C.', r: 'Americas', s: 'North America', p: 340003797, a: 9372610, m: 'United States dollar (USD)', l: ['English'] },
  { c: 'UY', n: 'Uruguay', k: 'Montevideo', r: 'Americas', s: 'South America', p: 3386588, a: 181034, m: 'Uruguayan peso (UYU)', l: ['Spanish'] },
  { c: 'UZ', n: 'Uzbekistan', k: 'Tashkent', r: 'Asia', s: 'Central Asia', p: 36361859, a: 447400, m: 'Uzbekistani soʻm (UZS)', l: ['Russian', 'Uzbek'] },
  { c: 'VA', n: 'Vatican City', k: 'Vatican City', r: 'Europe', s: 'Southern Europe', a: 0.44, m: 'Euro (EUR)', l: ['Italian', 'Latin'] },
  { c: 'VC', n: 'Saint Vincent and the Grenadines', k: 'Kingstown', r: 'Americas', s: 'Caribbean', p: 100616, a: 389, m: 'Eastern Caribbean dollar (XCD)', l: ['English'] },
  { c: 'VE', n: 'Venezuela', k: 'Caracas', r: 'Americas', s: 'South America', p: 28405543, a: 916445, m: 'Venezuelan bolívar soberano (VES)', l: ['Spanish'] },
  { c: 'VG', n: 'British Virgin Islands', k: 'Road Town', r: 'Americas', s: 'Caribbean', p: 39471, a: 151, m: 'United States dollar (USD)', l: ['English'] },
  { c: 'VI', n: 'United States Virgin Islands', k: 'Charlotte Amalie', r: 'Americas', s: 'Caribbean', p: 104377, a: 347, m: 'United States dollar (USD)', l: ['English'] },
  { c: 'VN', n: 'Vietnam', k: 'Hanoi', r: 'Asia', s: 'South-Eastern Asia', p: 100987686, a: 331212, m: 'Vietnamese đồng (VND)', l: ['Vietnamese'] },
  { c: 'VU', n: 'Vanuatu', k: 'Port Vila', r: 'Oceania', s: 'Melanesia', p: 327777, a: 12189, m: 'Vanuatu vatu (VUV)', l: ['Bislama', 'English', 'French'] },
  { c: 'WF', n: 'Wallis and Futuna', k: 'Mata-Utu', r: 'Oceania', s: 'Polynesia', a: 142, m: 'CFP franc (XPF)', l: ['French'] },
  { c: 'WS', n: 'Samoa', k: 'Apia', r: 'Oceania', s: 'Polynesia', p: 218019, a: 2842, m: 'Samoan tālā (WST)', l: ['English', 'Samoan'] },
  { c: 'XK', n: 'Kosovo', k: 'Pristina', r: 'Europe', s: 'Southeast Europe', a: 10908, m: 'Euro (EUR)', l: ['Albanian', 'Serbian'] },
  { c: 'YE', n: 'Yemen', k: 'Sana\'a', r: 'Asia', s: 'Western Asia', p: 40583164, a: 527968, m: 'Yemeni rial (YER)', l: ['Arabic'] },
  { c: 'YT', n: 'Mayotte', k: 'Mamoudzou', r: 'Africa', s: 'Eastern Africa', a: 374, m: 'Euro (EUR)', l: ['French'] },
  { c: 'ZA', n: 'South Africa', k: 'Pretoria', r: 'Africa', s: 'Southern Africa', p: 64007187, a: 1221037, m: 'South African rand (ZAR)', l: ['Afrikaans', 'English', 'Southern Ndebele'] },
  { c: 'ZM', n: 'Zambia', k: 'Lusaka', r: 'Africa', s: 'Eastern Africa', p: 21314956, a: 752612, m: 'Zambian kwacha (ZMW)', l: ['English'] },
  { c: 'ZW', n: 'Zimbabwe', k: 'Harare', r: 'Africa', s: 'Eastern Africa', p: 16634373, a: 390757, m: 'Zimbabwe Gold (ZWG)', l: ['English', 'Shona', 'Northern Ndebele'] },
];

function expand(row: CompactCountry): CountryProfile {
  return {
    code: row.c,
    name: row.n,
    capital: row.k,
    region: row.r,
    subregion: row.s,
    population: row.p,
    areaKm2: row.a,
    currency: row.m,
    languages: row.l,
  };
}

export const COUNTRIES: readonly CountryProfile[] = COMPACT_COUNTRIES.map(expand);

const BY_CODE = new Map<string, CountryProfile>(COUNTRIES.map((c) => [c.code, c]));

function foldName(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Common alternative names → ISO code (mledoze uses the short common name). */
const NAME_ALIASES: Record<string, string> = {
  usa: 'US',
  'united states of america': 'US',
  us: 'US',
  uk: 'GB',
  'great britain': 'GB',
  britain: 'GB',
  england: 'GB',
  scotland: 'GB',
  wales: 'GB',
  'south korea': 'KR',
  korea: 'KR',
  'north korea': 'KP',
  russia: 'RU',
  'russian federation': 'RU',
  'czech republic': 'CZ',
  "cote d'ivoire": 'CI',
  'cote d ivoire': 'CI',
  turkiye: 'TR',
  burma: 'MM',
  uae: 'AE',
  'the netherlands': 'NL',
  holland: 'NL',
  'vatican city': 'VA',
  'east timor': 'TL',
  swaziland: 'SZ',
  'cape verde': 'CV',
  macedonia: 'MK',
  'democratic republic of the congo': 'CD',
  'dr congo': 'CD',
  'republic of the congo': 'CG',
  'people s republic of china': 'CN',
  prc: 'CN',
};

const BY_NAME = new Map<string, CountryProfile>();
for (const c of COUNTRIES) BY_NAME.set(foldName(c.name), c);
for (const [alias, code] of Object.entries(NAME_ALIASES)) {
  const profile = BY_CODE.get(code);
  if (profile) BY_NAME.set(foldName(alias), profile);
}

/** Lookup by ISO-3166-1 alpha-2 (case-insensitive). */
export function getCountryByCode(code: string | null | undefined): CountryProfile | null {
  if (!code || typeof code !== 'string') return null;
  return BY_CODE.get(code.trim().toUpperCase()) ?? null;
}

/** Lookup by English common name or alias (diacritic/case-insensitive). */
export function getCountryByName(name: string | null | undefined): CountryProfile | null {
  if (!name || typeof name !== 'string') return null;
  const folded = foldName(name);
  return BY_NAME.get(folded) ?? BY_NAME.get(folded.replace(/^the /, '')) ?? null;
}

/** Best-effort ISO code for a country name ('Japan' → 'JP'); null when unknown. */
export function countryCodeFromName(name: string | null | undefined): string | null {
  return getCountryByName(name)?.code ?? null;
}

function isIso2(code: string | null | undefined): code is string {
  return typeof code === 'string' && /^[A-Za-z]{2}$/.test(code.trim());
}

/** FlagCDN SVG URL (`https://flagcdn.com/{cc}.svg`), or null for invalid codes. */
export function getFlagSvgUrl(code: string | null | undefined): string | null {
  if (!isIso2(code)) return null;
  return `https://flagcdn.com/${code.trim().toLowerCase()}.svg`;
}

const FLAGCDN_PNG_WIDTHS = [20, 40, 80, 160, 320, 640, 1280, 2560] as const;

/** FlagCDN PNG URL at a supported width (`https://flagcdn.com/w{width}/{cc}.png`). */
export function getFlagPngUrl(code: string | null | undefined, width = 80): string | null {
  if (!isIso2(code)) return null;
  const w = FLAGCDN_PNG_WIDTHS.find((step) => step >= width) ?? 2560;
  return `https://flagcdn.com/w${w}/${code.trim().toLowerCase()}.png`;
}

/** Unicode regional-indicator flag emoji ('JP' → 🇯🇵); empty string for invalid codes. */
export function getFlagEmoji(code: string | null | undefined): string {
  if (!isIso2(code)) return '';
  const upper = code.trim().toUpperCase();
  return String.fromCodePoint(...[...upper].map((ch) => 0x1f1e6 + ch.charCodeAt(0) - 65));
}
