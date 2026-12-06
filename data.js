/* =====================================================================
   CONFLIT — données du jeu : unités, terrains, rythme, scénarios, villes.
   C'est ici que l'on règle l'équilibrage.
   ===================================================================== */
'use strict';

/* secondes de jeu écoulées par seconde réelle, pour les vitesses 1 à 4 */
const GAME_SPEEDS = [0, 1 / 12, 1 / 6, 1 / 3, 2 / 3];

/* réparation : points de force rendus par seconde de jeu, et rayon d'une ville */
const REPAIR_RATE = 5;
const REPAIR_RADIUS = 0.9;
const PORT_REPAIR_RATE = 4;

/* prise d'une ville ou d'un puits : distance (en degrés) et pertes dues à la milice neutre */
const CAPTURE_RADIUS = 0.9;
const MILITIA_LOSS = 15;

const T = { SEA: 0, PLAIN: 1, FOREST: 2, DESERT: 3, MOUNT: 4, JUNGLE: 5, TUNDRA: 6, ICE: 7, LAKE: 8, PASS: 9 };
const TERRAIN_NAMES = ['Mer', 'Plaine', 'Forêt', 'Désert', 'Montagne', 'Jungle', 'Toundra', 'Glace', 'Lac', 'Détroit / canal'];
const LAND_SPEED = [0.6, 1, 0.75, 0.7, 0.45, 0.55, 0.65, 0.4, 0, 1];
const DEFENSE = [1, 1, 0.8, 1, 0.6, 0.75, 1, 1, 1, 1];
const ATTRITION = [0, 0, 0, 0.6, 0, 0.5, 0.3, 1.0, 0, 0];

/* cost : prix   speed : vitesse   atk : puissance   range : portée   vision : détection
   oil : pétrole consommé par mois   aa : défense contre avions   airAtk : combat aérien   radius : rayon d'action */
const TYPES = {
  inf:  { name: 'Infanterie',   cost: 20, speed: 0.5,  atk: 6,  range: 1.1, vision: 3.5, oil: 0, aa: 1.2 },
  cav:  { name: 'Cavalerie',    cost: 36, speed: 0.95, atk: 8,  range: 1.0, vision: 5.5, oil: 0, aa: 0.8 },
  tank: { name: 'Blindés',      cost: 40, speed: 0.85, atk: 11, range: 1.0, vision: 4,   oil: 1, aa: 1.2 },
  cru:  { name: 'Croiseur',     cost: 60, speed: 1.5,  atk: 10, range: 2.0, vision: 6,   oil: 1, aa: 4, naval: true },
  sub:  { name: 'Sous-marin',   cost: 44, speed: 1.05, atk: 13, range: 1.4, vision: 3.5, oil: 0, aa: 0, naval: true },
  car:  { name: 'Porte-avions', cost: 90, speed: 1.25, atk: 3,  range: 1.4, vision: 7,   oil: 2, aa: 5, naval: true, hangar: 3 },
  fig:  { name: 'Chasseurs',    cost: 35, speed: 4,    atk: 4,  range: 1.2, vision: 5,   oil: 1, aa: 0, air: true, airAtk: 14, radius: 12 },
  bom:  { name: 'Bombardiers',  cost: 55, speed: 3,    atk: 15, range: 1.2, vision: 4,   oil: 2, aa: 0, air: true, airAtk: 3,  radius: 22 },
  drn:  { name: 'Drones',       cost: 24, speed: 3,    atk: 6,  range: 1.2, vision: 8,   oil: 0, aa: 0, air: true, airAtk: 0,  radius: 28 }
};
const SPECIALS = {
  missile: { name: 'Missile nucléaire', cost: 170 },
  sat:     { name: 'Satellite espion',  cost: 70 }
};
const CITY_HANGAR = 4;          // escadrilles par ville
const STATION_TIME = 5;         // durée d'une frappe au-dessus de l'objectif
const NUKE_RADIUS = 1.8;
const RUIN_MONTHS = 12;
const SCAN_RADIUS = 9;
const SCAN_TIME = 20;
const OIL_BASE = 15;           // production de pétrole assurée à chaque camp
const AID_COST = 25;
const AID_STEP = 40;            // influence gagnée par versement (la ville rallie à 100)

const TRANSPORT_SPEED = 1.2;
const MONTH = 20;              // secondes de jeu entre deux revenus
const MAX_UNITS = 90;
const SUB_DETECT = 1.8;
const CITY_VISION = 4.5;
const SIDE_NAMES = ['Neutre', 'Bleu', 'Rouge'];

/* champs pétrolifères : nom, longitude, latitude, barils par mois */
const OIL_LIST = [
  ['Bakou', 49.5, 40.5, 8], ['Maïkop', 40.1, 44.6, 4], ['Samotlor', 76.7, 61.1, 8], ['Ploiesti', 26.0, 44.9, 4],
  ['Kirkouk', 44.4, 35.5, 7], ['Abadan', 48.6, 30.6, 7], ['Koweït', 47.6, 29.2, 8], ['Dhahran', 49.8, 26.0, 10],
  ['Hassi Messaoud', 6.0, 31.7, 5], ['Zelten', 19.8, 28.7, 5], ['Port Harcourt', 7.0, 5.1, 5],
  ['Maracaibo', -71.9, 10.2, 7], ['Tampico', -98.1, 22.4, 5], ['Texas', -102.1, 31.9, 10],
  ['Alberta', -113.5, 56.7, 6], ['Prudhoe Bay', -148.6, 70.0, 6], ['Daqing', 125.0, 46.6, 6], ['Palembang', 104.5, -3.0, 5]
];

/* ---------- scénarios ----------
   Les villes sont désignées par leur nom de 1914 ; « rename » donne le nom d'époque [ville, pays].
   Dans « deploy », 'Paris*3' signifie trois unités à Paris. */
const RENAME_SOVIET = {
  'Pétrograd': ['Léningrad', 'URSS'], 'Tsaritsyne': ['Stalingrad', 'URSS'], 'Iekaterinbourg': ['Sverdlovsk', 'URSS'],
  'Moscou': ['Moscou', 'URSS'], 'Kiev': ['Kiev', 'URSS'], 'Minsk': ['Minsk', 'URSS'], 'Odessa': ['Odessa', 'URSS'],
  'Sébastopol': ['Sébastopol', 'URSS'], 'Tiflis': ['Tbilissi', 'URSS'], 'Arkhangelsk': ['Arkhangelsk', 'URSS'],
  'Tachkent': ['Tachkent', 'URSS'], 'Omsk': ['Omsk', 'URSS'], 'Irkoutsk': ['Irkoutsk', 'URSS'], 'Vladivostok': ['Vladivostok', 'URSS']
};
const RENAME_MODERN = {
  'Constantinople': ['Istanbul', 'Turquie'], 'Smyrne': ['Izmir', 'Turquie'], 'Ankara': ['Ankara', 'Turquie'], 'Erzurum': ['Erzurum', 'Turquie'],
  'Christiania': ['Oslo', 'Norvège'], 'Lemberg': ['Lvov', 'URSS'], 'Breslau': ['Wroclaw', 'Pologne'], 'Königsberg': ['Kaliningrad', 'URSS'],
  'Tsingtao': ['Qingdao', 'Chine'], 'Batavia': ['Jakarta', 'Indonésie'], 'Léopoldville': ['Kinshasa', 'Zaïre'], 'Trieste': ['Trieste', 'Italie'],
  'Sarajevo': ['Sarajevo', 'Yougoslavie'], 'Belgrade': ['Belgrade', 'Yougoslavie'], 'Varsovie': ['Varsovie', 'Pologne'], 'Riga': ['Riga', 'URSS'],
  'Prague': ['Prague', 'Tchécoslovaquie'], 'Vienne': ['Vienne', 'Autriche'], 'Budapest': ['Budapest', 'Hongrie'], 'Strasbourg': ['Strasbourg', 'France'],
  'Alep': ['Alep', 'Syrie'], 'Damas': ['Damas', 'Syrie'], 'Jérusalem': ['Jérusalem', 'Israël'], 'Bagdad': ['Bagdad', 'Irak'], 'Bassora': ['Bassora', 'Irak'],
  'Douala': ['Douala', 'Cameroun'], 'Dar es Salaam': ['Dar es Salaam', 'Tanzanie'], 'Windhoek': ['Windhoek', 'Namibie'], 'Saïgon': ['Hô Chi Minh-Ville', 'Viêt Nam'],
  'Téhéran': ['Téhéran', 'Iran'], 'Bangkok': ['Bangkok', 'Thaïlande'], 'Addis-Abeba': ['Addis-Abeba', 'Éthiopie'], 'La Mecque': ['La Mecque', 'Arabie saoudite']
};
const SOVIET_CITIES = Object.keys(RENAME_SOVIET).concat(['Riga', 'Lemberg', 'Königsberg']);
const US_CITIES = ['New York', 'Washington', 'Boston', 'Chicago', 'La Nouvelle-Orléans', 'Denver', 'San Francisco', 'Anchorage', 'Honolulu'];

const SCENARIOS = {
  '1914': {
    note: 'La Grande Guerre : infanterie, cavalerie, croiseurs, sous-marins. Ni avions ni artifices.',
    title: 'Les Tranchées', year: 1914, month: 7, money: 60,
    sides: ['Neutre', 'Entente', 'Empires centraux'],
    units: ['inf', 'cav', 'cru', 'sub'],
    deploy: {
      1: { inf: ['Paris*3', 'Lyon*2', 'Londres*2', 'Glasgow', 'Liverpool', 'Varsovie*3', 'Kiev*2', 'Minsk', 'Riga', 'Pétrograd*2', 'Moscou', 'Odessa', 'Tiflis', 'Belgrade*2', 'Bruxelles', 'Le Caire', 'Delhi', 'Bombay', 'Alger', 'Tokyo', 'Vladivostok', 'Montréal', 'Nairobi', 'Lagos', 'Le Cap'],
           cav: ['Paris', 'Varsovie', 'Moscou'], cru: ['Londres*2', 'Glasgow', 'Brest', 'Marseille', 'Alexandrie', 'Singapour', 'Tokyo', 'Sébastopol', 'Pétrograd'], sub: ['Liverpool', 'Brest'] },
      2: { inf: ['Berlin*2', 'Cologne*3', 'Strasbourg*2', 'Königsberg*2', 'Breslau*2', 'Munich', 'Vienne*2', 'Lemberg*2', 'Sarajevo', 'Budapest', 'Constantinople*2', 'Erzurum', 'Damas', 'Bagdad', 'Sofia', 'Dar es Salaam', 'Tsingtao', 'Windhoek', 'Douala'],
           cav: ['Berlin', 'Vienne', 'Königsberg', 'Alep', 'Budapest'], cru: ['Hambourg*2', 'Kiel*2', 'Trieste', 'Constantinople'], sub: ['Kiel*2', 'Hambourg', 'Trieste'] }
    }
  },
  '1941': {
    note: 'Blindés, porte-avions, chasseurs et bombardiers sur tous les océans.',
    title: 'Guerre totale', year: 1941, month: 11, money: 90, air: true,
    sides: ['Neutre', 'Alliés', 'Axe'],
    units: ['inf', 'tank', 'cru', 'sub', 'car', 'fig', 'bom'],
    rename: Object.assign({}, RENAME_SOVIET, { 'Christiania': ['Oslo', 'Norvège'], 'Constantinople': ['Istanbul', 'Turquie'], 'Smyrne': ['Izmir', 'Turquie'],
      'Léopoldville': ['Léopoldville', 'Congo'], 'Vienne': ['Vienne', 'Reich'], 'Prague': ['Prague', 'Reich'], 'Strasbourg': ['Strasbourg', 'Reich'],
      'Breslau': ['Breslau', 'Allemagne'], 'Lemberg': ['Lvov', 'URSS'], 'Tsingtao': ['Tsingtao', 'Chine occupée'], 'Budapest': ['Budapest', 'Hongrie'] }),
    own: {
      1: ['Londres', 'Liverpool', 'Glasgow', 'Gibraltar', 'Le Caire', 'Alexandrie', 'Khartoum', 'Aden', 'Bombay', 'Delhi', 'Calcutta', 'Singapour', 'Le Cap', 'Nairobi', 'Lagos', 'Sydney', 'Perth', 'Auckland', 'Montréal', 'Halifax', 'Vancouver', 'Batavia', 'Manille', 'Léopoldville', 'Reykjavik', 'Bagdad', 'Bassora', 'Jérusalem',
          'Pétrograd', 'Moscou', 'Tsaritsyne', 'Tiflis', 'Arkhangelsk', 'Iekaterinbourg', 'Tachkent', 'Omsk', 'Irkoutsk', 'Vladivostok', 'Sébastopol', ...US_CITIES],
      2: ['Berlin', 'Hambourg', 'Kiel', 'Cologne', 'Munich', 'Breslau', 'Königsberg', 'Strasbourg', 'Vienne', 'Prague', 'Budapest', 'Trieste', 'Sarajevo', 'Belgrade', 'Sofia', 'Bucarest', 'Athènes', 'Varsovie', 'Lemberg', 'Minsk', 'Kiev', 'Odessa', 'Riga', 'Paris', 'Brest', 'Bordeaux', 'Bruxelles', 'Amsterdam', 'Copenhague', 'Christiania', 'Rome', 'Milan', 'Naples', 'Tripoli',
          'Tokyo', 'Nagasaki', 'Tsingtao', 'Pékin', 'Shanghai', 'Hong Kong', 'Saïgon', 'Bangkok']
    },
    capitals: { 1: ['Londres', 'Moscou', 'Washington'], 2: ['Berlin', 'Rome', 'Tokyo'] },
    deploy: {
      1: { inf: ['Londres*3', 'Liverpool', 'Moscou*4', 'Pétrograd*3', 'Tsaritsyne*2', 'Sébastopol', 'Le Caire*2', 'Delhi*2', 'Singapour', 'Sydney', 'Washington*2', 'New York', 'San Francisco', 'Manille', 'Vladivostok*2', 'Irkoutsk'],
           tank: ['Moscou*3', 'Le Caire*2', 'Londres', 'Washington', 'Tsaritsyne'], cru: ['Londres*2', 'Glasgow*2', 'Alexandrie*2', 'Honolulu*2', 'San Francisco', 'New York', 'Singapour', 'Sydney'],
           sub: ['Liverpool', 'Honolulu', 'Pétrograd', 'Halifax'], car: ['Londres', 'Honolulu*2', 'San Francisco'], fig: ['Londres*3', 'Moscou*2', 'Le Caire', 'Washington', 'Honolulu'], bom: ['Londres*2', 'Moscou', 'Delhi'] },
      2: { inf: ['Berlin*3', 'Paris*2', 'Brest', 'Varsovie*2', 'Minsk*3', 'Kiev*3', 'Riga*2', 'Odessa', 'Bucarest', 'Rome*2', 'Tripoli*2', 'Athènes', 'Christiania', 'Tokyo*3', 'Pékin*2', 'Shanghai', 'Saïgon*2', 'Bangkok', 'Hong Kong'],
           tank: ['Minsk*3', 'Kiev*3', 'Riga', 'Tripoli*2', 'Berlin'], cru: ['Kiel*2', 'Brest', 'Naples*2', 'Tokyo*3', 'Nagasaki*2', 'Saïgon'],
           sub: ['Kiel*2', 'Brest*2', 'Bordeaux', 'Tokyo'], car: ['Tokyo*2', 'Nagasaki'], fig: ['Berlin*2', 'Paris', 'Minsk', 'Tokyo*2', 'Saïgon', 'Rome'], bom: ['Paris', 'Varsovie', 'Saïgon', 'Tripoli'] }
    }
  },
  '1983': {
    note: 'La guerre froide devient chaude : missiles nucléaires, satellites, pétrole, aide étrangère.',
    title: 'Équilibre de la terreur', year: 1983, month: 10, money: 120, air: true, nukes: 2, sat: 1, oil: true, aid: true,
    boost: { 2: 1.7 },
    wells: { 1: ['Texas', 'Alberta', 'Prudhoe Bay'], 2: ['Bakou', 'Maïkop', 'Samotlor', 'Ploiesti'] },
    sides: ['Neutre', 'OTAN', 'Pacte de Varsovie'],
    units: ['inf', 'tank', 'cru', 'sub', 'car', 'fig', 'bom'],
    rename: Object.assign({}, RENAME_MODERN, RENAME_SOVIET, { 'Berlin': ['Berlin-Est', 'RDA'], 'Hambourg': ['Hambourg', 'RFA'], 'Kiel': ['Kiel', 'RFA'], 'Cologne': ['Cologne', 'RFA'], 'Munich': ['Munich', 'RFA'] }),
    own: {
      1: ['Paris', 'Lyon', 'Marseille', 'Bordeaux', 'Brest', 'Strasbourg', 'Londres', 'Liverpool', 'Glasgow', 'Gibraltar', 'Hambourg', 'Kiel', 'Cologne', 'Munich', 'Rome', 'Milan', 'Naples', 'Trieste', 'Madrid', 'Barcelone', 'Lisbonne', 'Bruxelles', 'Amsterdam', 'Copenhague', 'Christiania', 'Reykjavik', 'Athènes', 'Constantinople', 'Smyrne', 'Ankara', 'Erzurum',
          'Montréal', 'Halifax', 'Vancouver', 'Tokyo', 'Nagasaki', 'Sydney', 'Perth', 'Auckland', 'Manille', 'Panama', 'Jérusalem', ...US_CITIES],
      2: [...SOVIET_CITIES, 'Berlin', 'Varsovie', 'Breslau', 'Prague', 'Budapest', 'Sofia', 'Bucarest', 'La Havane', 'Saïgon', 'Kaboul', 'Addis-Abeba', 'Aden']
    },
    capitals: { 1: ['Washington', 'Londres', 'Paris'], 2: ['Moscou', 'Berlin', 'Varsovie'] },
    deploy: {
      1: { inf: ['Cologne*3', 'Munich*2', 'Hambourg*2', 'Paris*2', 'Londres', 'Washington*2', 'New York', 'San Francisco', 'Anchorage', 'Tokyo*2', 'Ankara', 'Erzurum', 'Christiania', 'Rome', 'Trieste'],
           tank: ['Cologne*3', 'Munich*2', 'Hambourg*2', 'Strasbourg', 'Washington', 'Constantinople'], cru: ['Londres', 'Brest', 'Naples', 'New York', 'San Francisco', 'Tokyo', 'Halifax'],
           sub: ['Glasgow*2', 'Boston', 'San Francisco', 'Honolulu'], car: ['Boston', 'Naples', 'Honolulu', 'Tokyo'], fig: ['Londres*2', 'Cologne*2', 'Washington*2', 'Tokyo*2', 'Anchorage', 'Ankara'], bom: ['Londres*2', 'Washington', 'Anchorage', 'Ankara'] },
      2: { inf: ['Berlin*3', 'Prague*2', 'Breslau', 'Varsovie*2', 'Budapest', 'Moscou*3', 'Pétrograd', 'Minsk', 'Kiev', 'Tiflis*2', 'Vladivostok*2', 'Irkoutsk', 'Kaboul', 'La Havane', 'Saïgon'],
           tank: ['Berlin*4', 'Prague*3', 'Breslau*2', 'Minsk*2', 'Budapest', 'Tiflis'], cru: ['Pétrograd', 'Sébastopol*2', 'Vladivostok*2', 'La Havane'],
           sub: ['Arkhangelsk*3', 'Pétrograd', 'Vladivostok*2', 'La Havane'], car: ['Vladivostok', 'Sébastopol'], fig: ['Berlin*3', 'Moscou*2', 'Vladivostok*2', 'La Havane', 'Tiflis'], bom: ['Minsk*2', 'Moscou', 'Vladivostok', 'La Havane'] }
    }
  },
  '2040': {
    note: 'Un conflit imaginaire : tout l’arsenal moderne, drones compris.',
    title: 'Demain', year: 2040, month: 0, money: 150, air: true, nukes: 1, sat: 2, oil: true, aid: true,
    boost: { 2: 2.5 },        // moins de villes, mais une industrie de guerre plus productive
    wells: { 1: ['Texas', 'Alberta', 'Prudhoe Bay', 'Ploiesti'], 2: ['Maïkop', 'Samotlor', 'Daqing', 'Maracaibo'] },
    sides: ['Neutre', 'Alliance', 'Coalition'],
    units: ['inf', 'tank', 'cru', 'sub', 'car', 'fig', 'bom', 'drn'],
    rename: Object.assign({}, RENAME_MODERN, { 'Pétrograd': ['Saint-Pétersbourg', 'Russie'], 'Tsaritsyne': ['Volgograd', 'Russie'], 'Tiflis': ['Tbilissi', 'Géorgie'], 'Lemberg': ['Lviv', 'Ukraine'], 'Königsberg': ['Kaliningrad', 'Russie'], 'Riga': ['Riga', 'Lettonie'], 'Kiev': ['Kyiv', 'Ukraine'], 'Odessa': ['Odessa', 'Ukraine'], 'Léopoldville': ['Kinshasa', 'Congo'] }),
    own: {
      1: ['Paris', 'Lyon', 'Marseille', 'Bordeaux', 'Brest', 'Strasbourg', 'Londres', 'Liverpool', 'Glasgow', 'Dublin', 'Berlin', 'Hambourg', 'Kiel', 'Cologne', 'Munich', 'Rome', 'Milan', 'Naples', 'Trieste', 'Madrid', 'Barcelone', 'Lisbonne', 'Bruxelles', 'Amsterdam', 'Copenhague', 'Christiania', 'Stockholm', 'Reykjavik', 'Athènes', 'Varsovie', 'Breslau', 'Prague', 'Vienne', 'Bucarest', 'Sofia', 'Riga', 'Kiev', 'Lemberg', 'Odessa',
          'Montréal', 'Halifax', 'Vancouver', 'Tokyo', 'Nagasaki', 'Sydney', 'Perth', 'Auckland', 'Manille', 'Delhi', 'Bombay', 'Calcutta', ...US_CITIES],
      2: ['Moscou', 'Pétrograd', 'Minsk', 'Sébastopol', 'Tsaritsyne', 'Arkhangelsk', 'Iekaterinbourg', 'Omsk', 'Irkoutsk', 'Vladivostok', 'Königsberg', 'Pékin', 'Shanghai', 'Tsingtao', 'Hong Kong', 'Téhéran', 'Tachkent', 'Kaboul', 'La Havane', 'Caracas', 'Bangkok', 'Damas']
    },
    capitals: { 1: ['Washington', 'Bruxelles', 'Tokyo'], 2: ['Pékin', 'Moscou', 'Téhéran'] },
    deploy: {
      1: { inf: ['Varsovie*3', 'Kiev*3', 'Riga*2', 'Bruxelles*2', 'Berlin', 'Tokyo*2', 'Washington*2', 'Delhi*3', 'Calcutta', 'Sydney', 'Manille', 'Bucarest'],
           tank: ['Varsovie*3', 'Kiev*2', 'Berlin*2', 'Delhi', 'Washington'], cru: ['Londres', 'Brest', 'Naples', 'New York', 'San Francisco', 'Tokyo*2', 'Sydney'],
           sub: ['Glasgow', 'Honolulu*2', 'Boston', 'Nagasaki'], car: ['Boston', 'Honolulu*2', 'Tokyo', 'Brest'], fig: ['Bruxelles*2', 'Varsovie*2', 'Tokyo*2', 'Washington', 'Delhi'], bom: ['Londres', 'Berlin', 'Tokyo', 'Washington'], drn: ['Varsovie', 'Kiev', 'Manille'] },
      2: { inf: ['Moscou*3', 'Minsk*3', 'Pétrograd*2', 'Sébastopol', 'Tsaritsyne*2', 'Pékin*4', 'Shanghai*2', 'Hong Kong*2', 'Téhéran*3', 'Kaboul', 'Vladivostok', 'Caracas'],
           tank: ['Minsk*3', 'Moscou*2', 'Pékin*3', 'Téhéran', 'Tsaritsyne'], cru: ['Pétrograd', 'Sébastopol', 'Shanghai*3', 'Tsingtao*2', 'Vladivostok'],
           sub: ['Arkhangelsk*2', 'Shanghai*2', 'Hong Kong', 'Vladivostok'], car: ['Shanghai', 'Hong Kong', 'Tsingtao'], fig: ['Minsk*2', 'Moscou', 'Pékin*2', 'Shanghai*2', 'Téhéran'], bom: ['Moscou', 'Pékin', 'Hong Kong', 'Téhéran'], drn: ['Minsk', 'Shanghai', 'Téhéran'] }
    }
  },
  'inconnue': {
    note: 'Après la catastrophe : carte noire, départ au hasard, explorez avant de conquérir.',
    title: 'Terre inconnue', year: null, month: 0, money: 100, air: true, sat: 1, fog: true,
    sides: ['Neutre', 'Expédition bleue', 'Expédition rouge'],
    units: ['inf', 'tank', 'cru', 'sub', 'car', 'fig', 'bom'],
    deploy: null          // positions tirées au sort
  }
};

/* ---------- villes ----------
   (camp et capitales indiqués ici : ceux de 1914 ; les autres époques les redéfinissent)
   n : nom    k : pays    s : camp (0 neutre, 1 bleu, 2 rouge)    i : revenu par mois
   c : capitale (1 = oui)    p : port (1 = oui)
   x, y, u, v, dx, dy : positions calculées avec la carte, à ne pas modifier */
const CITY_LIST = [
  { n: "Paris", k: "France", s: 1, i: 6, c: 1, p: 0,  x: 729, y: 246, u: 182.35, v: 61.523 },
  { n: "Lyon", k: "France", s: 1, i: 3, c: 0, p: 0,  x: 739, y: 261, u: 184.84, v: 65.45 },
  { n: "Marseille", k: "France", s: 1, i: 3, c: 0, p: 1,  x: 741, y: 273, u: 185.37, v: 68.476, dx: 741, dy: 274 },
  { n: "Bordeaux", k: "France", s: 1, i: 2, c: 0, p: 1,  x: 717, y: 266, u: 179.42, v: 66.59, dx: 714, dy: 266 },
  { n: "Brest", k: "France", s: 1, i: 2, c: 0, p: 1,  x: 702, y: 248, u: 175.51, v: 62.127, dx: 700, dy: 248 },
  { n: "Alger", k: "Algérie", s: 1, i: 2, c: 0, p: 1,  x: 732, y: 304, u: 183.06, v: 76.207, dx: 731, dy: 304 },
  { n: "Tunis", k: "Tunisie", s: 1, i: 1, c: 0, p: 1,  x: 760, y: 304, u: 190.17, v: 76.149, dx: 761, dy: 303 },
  { n: "Casablanca", k: "Maroc", s: 1, i: 1, c: 0, p: 1,  x: 689, y: 319, u: 172.41, v: 79.813, dx: 689, dy: 318 },
  { n: "Dakar", k: "Sénégal", s: 1, i: 1, c: 0, p: 1,  x: 650, y: 399, u: 162.55, v: 99.89, dx: 649, dy: 399 },
  { n: "Tananarive", k: "Madagascar", s: 1, i: 1, c: 0, p: 0,  x: 910, y: 535, u: 227.52, v: 133.787 },
  { n: "Saïgon", k: "Indochine", s: 1, i: 1, c: 0, p: 1,  x: 1146, y: 415, u: 286.7, v: 103.863, dx: 1147, dy: 417 },
  { n: "Londres", k: "Royaume-Uni", s: 1, i: 7, c: 1, p: 1,  x: 719, y: 232, u: 179.88, v: 58.056, dx: 719, dy: 236 },
  { n: "Liverpool", k: "Royaume-Uni", s: 1, i: 3, c: 0, p: 1,  x: 708, y: 222, u: 177.02, v: 55.5, dx: 707, dy: 221 },
  { n: "Glasgow", k: "Royaume-Uni", s: 1, i: 3, c: 0, p: 1,  x: 703, y: 208, u: 175.75, v: 52.111, dx: 700, dy: 210 },
  { n: "Dublin", k: "Irlande", s: 1, i: 1, c: 0, p: 1,  x: 694, y: 222, u: 173.74, v: 55.582, dx: 696, dy: 222 },
  { n: "Gibraltar", k: "Gibraltar", s: 1, i: 1, c: 0, p: 1,  x: 698, y: 307, u: 174.645, v: 76.899, dx: 699, dy: 307 },
  { n: "Le Caire", k: "Égypte", s: 1, i: 2, c: 0, p: 0,  x: 844, y: 334, u: 211.24, v: 83.712 },
  { n: "Alexandrie", k: "Égypte", s: 1, i: 1, c: 0, p: 1,  x: 839, y: 329, u: 209.92, v: 82.448, dx: 838, dy: 329 },
  { n: "Khartoum", k: "Soudan", s: 1, i: 1, c: 0, p: 0,  x: 850, y: 396, u: 212.53, v: 99.011 },
  { n: "Aden", k: "Aden", s: 1, i: 1, c: 0, p: 1,  x: 900, y: 407, u: 225.03, v: 101.816, dx: 901, dy: 407 },
  { n: "Bombay", k: "Inde", s: 1, i: 3, c: 0, p: 1,  x: 1011, y: 381, u: 252.85, v: 95.437, dx: 1010, dy: 381 },
  { n: "Delhi", k: "Inde", s: 1, i: 3, c: 0, p: 0,  x: 1028, y: 340, u: 257.21, v: 85.249 },
  { n: "Calcutta", k: "Inde", s: 1, i: 2, c: 0, p: 1,  x: 1073, y: 367, u: 268.35, v: 91.752, dx: 1073, dy: 371 },
  { n: "Singapour", k: "Malaisie", s: 1, i: 1, c: 0, p: 1,  x: 1135, y: 453, u: 283.85, v: 113.384, dx: 1135, dy: 454 },
  { n: "Hong Kong", k: "Hong Kong", s: 1, i: 1, c: 0, p: 1,  x: 1176, y: 368, u: 294.17, v: 92.015, dx: 1177, dy: 368 },
  { n: "Le Cap", k: "Afrique du Sud", s: 1, i: 1, c: 0, p: 1,  x: 793, y: 599, u: 198.43, v: 149.948, dx: 792, dy: 599 },
  { n: "Nairobi", k: "Afrique orientale", s: 1, i: 1, c: 0, p: 0,  x: 867, y: 463, u: 216.82, v: 115.974 },
  { n: "Lagos", k: "Nigeria", s: 1, i: 1, c: 0, p: 1,  x: 733, y: 432, u: 183.39, v: 108.215, dx: 733, dy: 433 },
  { n: "Sydney", k: "Australie", s: 1, i: 2, c: 0, p: 1,  x: 1324, y: 599, u: 331.21, v: 149.892, dx: 1325, dy: 599 },
  { n: "Perth", k: "Australie", s: 1, i: 1, c: 0, p: 1,  x: 1183, y: 590, u: 295.86, v: 147.75, dx: 1182, dy: 590 },
  { n: "Auckland", k: "Nouvelle-Zélande", s: 1, i: 1, c: 0, p: 1,  x: 1419, y: 613, u: 354.76, v: 153.277, dx: 1419, dy: 612 },
  { n: "Montréal", k: "Canada", s: 1, i: 2, c: 0, p: 1,  x: 425, y: 263, u: 106.43, v: 65.773, dx: 439, dy: 272 },
  { n: "Halifax", k: "Canada", s: 1, i: 1, c: 0, p: 1,  x: 465, y: 267, u: 116.42, v: 66.825, dx: 465, dy: 268 },
  { n: "Vancouver", k: "Canada", s: 1, i: 1, c: 0, p: 1,  x: 227, y: 243, u: 56.88, v: 60.981, dx: 220, dy: 247 },
  { n: "Pétrograd", k: "Russie", s: 1, i: 6, c: 1, p: 1,  x: 841, y: 184, u: 210.31, v: 46.2, dx: 835, dy: 184 },
  { n: "Moscou", k: "Russie", s: 1, i: 4, c: 0, p: 0,  x: 870, y: 209, u: 217.62, v: 52.265 },
  { n: "Kiev", k: "Russie", s: 1, i: 2, c: 0, p: 0,  x: 842, y: 237, u: 210.52, v: 59.456 },
  { n: "Varsovie", k: "Russie", s: 1, i: 2, c: 0, p: 0,  x: 804, y: 228, u: 201.01, v: 57.095 },
  { n: "Riga", k: "Russie", s: 1, i: 1, c: 0, p: 1,  x: 816, y: 202, u: 204.11, v: 50.566, dx: 815, dy: 201 },
  { n: "Minsk", k: "Russie", s: 1, i: 1, c: 0, p: 0,  x: 830, y: 219, u: 207.56, v: 54.831 },
  { n: "Odessa", k: "Russie", s: 1, i: 2, c: 0, p: 1,  x: 842, y: 258, u: 210.73, v: 64.549, dx: 843, dy: 258 },
  { n: "Sébastopol", k: "Russie", s: 1, i: 1, c: 0, p: 1,  x: 854, y: 267, u: 213.52, v: 66.886, dx: 853, dy: 267 },
  { n: "Tsaritsyne", k: "Russie", s: 1, i: 1, c: 0, p: 0,  x: 898, y: 246, u: 224.51, v: 61.716 },
  { n: "Tiflis", k: "Russie", s: 1, i: 1, c: 0, p: 0,  x: 899, y: 281, u: 224.79, v: 70.383 },
  { n: "Arkhangelsk", k: "Russie", s: 1, i: 1, c: 0, p: 1,  x: 882, y: 156, u: 220.54, v: 39.07, dx: 880, dy: 154 },
  { n: "Iekaterinbourg", k: "Russie", s: 1, i: 2, c: 0, p: 0,  x: 962, y: 202, u: 240.6, v: 50.723 },
  { n: "Tachkent", k: "Russie", s: 1, i: 1, c: 0, p: 0,  x: 996, y: 283, u: 249.24, v: 70.884 },
  { n: "Omsk", k: "Russie", s: 1, i: 1, c: 0, p: 0,  x: 1013, y: 213, u: 253.37, v: 53.327 },
  { n: "Irkoutsk", k: "Russie", s: 1, i: 1, c: 0, p: 0,  x: 1137, y: 228, u: 284.28, v: 57.014 },
  { n: "Vladivostok", k: "Russie", s: 1, i: 1, c: 0, p: 1,  x: 1247, y: 274, u: 311.89, v: 68.695, dx: 1248, dy: 275 },
  { n: "Belgrade", k: "Serbie", s: 1, i: 1, c: 0, p: 0,  x: 801, y: 266, u: 200.46, v: 66.64 },
  { n: "Bruxelles", k: "Belgique", s: 1, i: 2, c: 0, p: 0,  x: 737, y: 235, u: 184.35, v: 58.93 },
  { n: "Tokyo", k: "Japon", s: 1, i: 3, c: 0, p: 1,  x: 1279, y: 309, u: 319.75, v: 77.43, dx: 1283, dy: 309 },
  { n: "Nagasaki", k: "Japon", s: 1, i: 1, c: 0, p: 1,  x: 1239, y: 322, u: 309.87, v: 80.729, dx: 1238, dy: 322 },
  { n: "Berlin", k: "Allemagne", s: 2, i: 8, c: 1, p: 0,  x: 773, y: 226, u: 193.4, v: 56.705 },
  { n: "Hambourg", k: "Allemagne", s: 2, i: 4, c: 0, p: 1,  x: 759, y: 221, u: 189.99, v: 55.31, dx: 753, dy: 220 },
  { n: "Kiel", k: "Allemagne", s: 2, i: 2, c: 0, p: 1,  x: 760, y: 217, u: 190.14, v: 54.254, dx: 760, dy: 215 },
  { n: "Cologne", k: "Allemagne", s: 2, i: 4, c: 0, p: 0,  x: 747, y: 235, u: 186.96, v: 58.811 },
  { n: "Munich", k: "Allemagne", s: 2, i: 3, c: 0, p: 0,  x: 766, y: 249, u: 191.58, v: 62.447 },
  { n: "Breslau", k: "Allemagne", s: 2, i: 3, c: 0, p: 0,  x: 788, y: 234, u: 197.03, v: 58.586 },
  { n: "Königsberg", k: "Allemagne", s: 2, i: 2, c: 0, p: 1,  x: 802, y: 214, u: 200.51, v: 53.715, dx: 803, dy: 213 },
  { n: "Strasbourg", k: "Allemagne", s: 2, i: 2, c: 0, p: 0,  x: 751, y: 247, u: 187.75, v: 61.883 },
  { n: "Vienne", k: "Autriche-Hongrie", s: 2, i: 7, c: 1, p: 0,  x: 785, y: 249, u: 196.37, v: 62.358 },
  { n: "Budapest", k: "Autriche-Hongrie", s: 2, i: 4, c: 0, p: 0,  x: 796, y: 253, u: 199.04, v: 63.262 },
  { n: "Prague", k: "Autriche-Hongrie", s: 2, i: 3, c: 0, p: 0,  x: 777, y: 239, u: 194.42, v: 59.927 },
  { n: "Trieste", k: "Autriche-Hongrie", s: 2, i: 2, c: 0, p: 1,  x: 775, y: 262, u: 193.77, v: 65.587, dx: 774, dy: 262 },
  { n: "Lemberg", k: "Autriche-Hongrie", s: 2, i: 2, c: 0, p: 0,  x: 816, y: 241, u: 204.03, v: 60.254 },
  { n: "Sarajevo", k: "Autriche-Hongrie", s: 2, i: 1, c: 0, p: 0,  x: 793, y: 271, u: 198.41, v: 67.794 },
  { n: "Constantinople", k: "Empire ottoman", s: 2, i: 6, c: 1, p: 1,  x: 834, y: 284, u: 208.7, v: 71.182, dx: 834, dy: 285 },
  { n: "Smyrne", k: "Empire ottoman", s: 2, i: 2, c: 0, p: 1,  x: 828, y: 297, u: 207.14, v: 74.277, dx: 828, dy: 299 },
  { n: "Ankara", k: "Empire ottoman", s: 2, i: 2, c: 0, p: 0,  x: 851, y: 290, u: 212.85, v: 72.509 },
  { n: "Erzurum", k: "Empire ottoman", s: 2, i: 1, c: 0, p: 0,  x: 885, y: 290, u: 221.28, v: 72.544 },
  { n: "Alep", k: "Empire ottoman", s: 2, i: 1, c: 0, p: 0,  x: 868, y: 307, u: 217.16, v: 76.836 },
  { n: "Damas", k: "Empire ottoman", s: 2, i: 2, c: 0, p: 0,  x: 865, y: 319, u: 216.29, v: 79.88 },
  { n: "Jérusalem", k: "Empire ottoman", s: 2, i: 1, c: 0, p: 0,  x: 860, y: 327, u: 215.22, v: 81.807 },
  { n: "Bagdad", k: "Empire ottoman", s: 2, i: 2, c: 0, p: 0,  x: 897, y: 320, u: 224.37, v: 80.104 },
  { n: "Bassora", k: "Empire ottoman", s: 2, i: 1, c: 0, p: 1,  x: 911, y: 332, u: 227.82, v: 83.207, dx: 914, dy: 335 },
  { n: "Sofia", k: "Bulgarie", s: 2, i: 3, c: 0, p: 0,  x: 813, y: 276, u: 203.32, v: 69.204 },
  { n: "Dar es Salaam", k: "Afrique orientale allemande", s: 2, i: 2, c: 0, p: 1,  x: 877, y: 486, u: 219.27, v: 121.505, dx: 878, dy: 486 },
  { n: "Douala", k: "Cameroun", s: 2, i: 1, c: 0, p: 1,  x: 758, y: 442, u: 189.7, v: 110.632, dx: 757, dy: 443 },
  { n: "Windhoek", k: "Sud-Ouest africain", s: 2, i: 1, c: 0, p: 0,  x: 788, y: 550, u: 197.08, v: 137.627 },
  { n: "Tsingtao", k: "Tsingtao", s: 2, i: 2, c: 0, p: 1,  x: 1201, y: 307, u: 300.38, v: 76.985, dx: 1201, dy: 308 },
  { n: "Rome", k: "Italie", s: 0, i: 3, c: 0, p: 0,  x: 770, y: 280, u: 192.5, v: 70.179 },
  { n: "Milan", k: "Italie", s: 0, i: 2, c: 0, p: 0,  x: 756, y: 263, u: 189.19, v: 65.823 },
  { n: "Naples", k: "Italie", s: 0, i: 1, c: 0, p: 1,  x: 777, y: 285, u: 194.27, v: 71.42, dx: 775, dy: 285 },
  { n: "Tripoli", k: "Libye", s: 0, i: 1, c: 0, p: 1,  x: 772, y: 322, u: 193.19, v: 80.573, dx: 772, dy: 321 },
  { n: "Madrid", k: "Espagne", s: 0, i: 2, c: 0, p: 0,  x: 705, y: 287, u: 176.3, v: 71.93 },
  { n: "Barcelone", k: "Espagne", s: 0, i: 2, c: 0, p: 1,  x: 728, y: 283, u: 182.17, v: 70.777, dx: 729, dy: 283 },
  { n: "Lisbonne", k: "Portugal", s: 0, i: 1, c: 0, p: 1,  x: 683, y: 295, u: 170.86, v: 73.927, dx: 681, dy: 295 },
  { n: "Berne", k: "Suisse", s: 0, i: 1, c: 0, p: 0,  x: 749, y: 255, u: 187.45, v: 63.958 },
  { n: "Amsterdam", k: "Pays-Bas", s: 0, i: 2, c: 0, p: 1,  x: 739, y: 227, u: 184.9, v: 56.907, dx: 737, dy: 227 },
  { n: "Copenhague", k: "Danemark", s: 0, i: 1, c: 0, p: 1,  x: 770, y: 209, u: 192.57, v: 52.363, dx: 770, dy: 210 },
  { n: "Christiania", k: "Norvège", s: 0, i: 1, c: 0, p: 1,  x: 763, y: 184, u: 190.75, v: 46.245, dx: 762, dy: 189 },
  { n: "Stockholm", k: "Suède", s: 0, i: 2, c: 0, p: 1,  x: 792, y: 188, u: 198.07, v: 47.107, dx: 792, dy: 191 },
  { n: "Reykjavik", k: "Islande", s: 0, i: 1, c: 0, p: 1,  x: 632, y: 158, u: 158.1, v: 39.712, dx: 631, dy: 158 },
  { n: "Athènes", k: "Grèce", s: 0, i: 1, c: 0, p: 1,  x: 814, y: 299, u: 203.73, v: 74.788, dx: 814, dy: 300 },
  { n: "Bucarest", k: "Roumanie", s: 0, i: 2, c: 0, p: 0,  x: 824, y: 268, u: 206.1, v: 67.095 },
  { n: "Téhéran", k: "Perse", s: 0, i: 2, c: 0, p: 0,  x: 925, y: 309, u: 231.39, v: 77.418 },
  { n: "Kaboul", k: "Afghanistan", s: 0, i: 1, c: 0, p: 0,  x: 996, y: 314, u: 249.17, v: 78.733 },
  { n: "La Mecque", k: "Arabie", s: 0, i: 1, c: 0, p: 0,  x: 879, y: 371, u: 219.83, v: 92.938 },
  { n: "Addis-Abeba", k: "Abyssinie", s: 0, i: 1, c: 0, p: 0,  x: 875, y: 422, u: 218.75, v: 105.64 },
  { n: "Léopoldville", k: "Congo", s: 0, i: 1, c: 0, p: 0,  x: 781, y: 476, u: 195.31, v: 119.007 },
  { n: "Pékin", k: "Chine", s: 0, i: 3, c: 0, p: 0,  x: 1185, y: 290, u: 296.4, v: 72.544 },
  { n: "Shanghai", k: "Chine", s: 0, i: 3, c: 0, p: 1,  x: 1205, y: 329, u: 301.47, v: 82.415, dx: 1208, dy: 329 },
  { n: "Bangkok", k: "Siam", s: 0, i: 1, c: 0, p: 1,  x: 1122, y: 403, u: 280.5, v: 100.849, dx: 1122, dy: 405 },
  { n: "Batavia", k: "Indes néerlandaises", s: 0, i: 2, c: 0, p: 1,  x: 1147, y: 483, u: 286.85, v: 120.892, dx: 1147, dy: 482 },
  { n: "Manille", k: "Philippines", s: 0, i: 1, c: 0, p: 1,  x: 1203, y: 399, u: 300.98, v: 99.982, dx: 1200, dy: 399 },
  { n: "New York", k: "États-Unis", s: 0, i: 5, c: 0, p: 1,  x: 424, y: 286, u: 106.0, v: 71.586, dx: 424, dy: 287 },
  { n: "Washington", k: "États-Unis", s: 0, i: 3, c: 0, p: 0,  x: 411, y: 294, u: 102.96, v: 73.706 },
  { n: "Boston", k: "États-Unis", s: 0, i: 2, c: 0, p: 1,  x: 435, y: 278, u: 108.94, v: 69.614, dx: 437, dy: 278 },
  { n: "Chicago", k: "États-Unis", s: 0, i: 3, c: 0, p: 0,  x: 369, y: 280, u: 92.37, v: 70.191 },
  { n: "La Nouvelle-Orléans", k: "États-Unis", s: 0, i: 2, c: 0, p: 1,  x: 359, y: 335, u: 89.93, v: 83.821, dx: 363, dy: 335 },
  { n: "Denver", k: "États-Unis", s: 0, i: 1, c: 0, p: 0,  x: 300, y: 290, u: 75.01, v: 72.733 },
  { n: "San Francisco", k: "États-Unis", s: 0, i: 3, c: 0, p: 1,  x: 230, y: 300, u: 57.58, v: 75.031, dx: 229, dy: 300 },
  { n: "Anchorage", k: "Alaska", s: 0, i: 1, c: 0, p: 1,  x: 120, y: 177, u: 30.1, v: 44.27, dx: 119, dy: 177 },
  { n: "Honolulu", k: "Hawaï", s: 0, i: 1, c: 0, p: 1,  x: 88, y: 372, u: 22.14, v: 93.053, dx: 89, dy: 372 },
  { n: "Mexico", k: "Mexique", s: 0, i: 2, c: 0, p: 0,  x: 323, y: 380, u: 80.87, v: 95.011 },
  { n: "La Havane", k: "Cuba", s: 0, i: 1, c: 0, p: 1,  x: 390, y: 364, u: 97.62, v: 91.162, dx: 389, dy: 364 },
  { n: "Panama", k: "Panama", s: 0, i: 1, c: 0, p: 1,  x: 403, y: 422, u: 100.75, v: 105.56, dx: 403, dy: 423 },
  { n: "Caracas", k: "Venezuela", s: 0, i: 1, c: 0, p: 1,  x: 452, y: 416, u: 113.1, v: 104.157, dx: 452, dy: 415 },
  { n: "Bogota", k: "Colombie", s: 0, i: 1, c: 0, p: 0,  x: 423, y: 439, u: 105.93, v: 109.971 },
  { n: "Lima", k: "Pérou", s: 0, i: 1, c: 0, p: 1,  x: 411, y: 507, u: 102.96, v: 126.792, dx: 410, dy: 507 },
  { n: "Santiago", k: "Chili", s: 0, i: 1, c: 0, p: 0,  x: 437, y: 597, u: 109.33, v: 149.421 },
  { n: "Buenos Aires", k: "Argentine", s: 0, i: 3, c: 0, p: 1,  x: 486, y: 602, u: 121.62, v: 150.714, dx: 487, dy: 602 },
  { n: "Rio de Janeiro", k: "Brésil", s: 0, i: 2, c: 0, p: 1,  x: 547, y: 551, u: 136.83, v: 137.995, dx: 547, dy: 552 },
  { n: "Belém", k: "Brésil", s: 0, i: 1, c: 0, p: 1,  x: 526, y: 464, u: 131.5, v: 116.134, dx: 526, dy: 462 },
];
