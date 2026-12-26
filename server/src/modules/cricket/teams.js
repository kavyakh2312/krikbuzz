// Fictional teams and players. Batting order; `bowls` marks the attack.
// The ids are older than the names. Saved matches and ball records use them, so they stay.
const squad = (id, name, short, color, players) => ({
  id, name, short, color,
  players: players.map(([n, bowls], i) => ({ id: `${id}-${i + 1}`, name: n, bowls: Boolean(bowls) })),
});

export const DEMO_TEAMS = [
  squad('mum', 'Jaipur Falcons', 'JAI', '#f0699f', [
    ['Arjun Salvi'], ['Kabir Rane'], ['Vihaan Kulkarni'], ['Rehan Shaikh'], ['Dev Mhatre'],
    ['Ishaan Pawar', 1], ['Neil Dsouza', 1], ['Omkar Jadhav', 1], ['Farhan Qureshi', 1], ['Tejas Gawde', 1], ['Yash Bhosle', 1],
  ]),
  squad('del', 'Bhopal Arrows', 'BHO', '#2fb5a8', [
    ['Karan Bhatia'], ['Aarav Sethi'], ['Zaid Anwar'], ['Rohan Dagar'], ['Nikhil Tanwar'],
    ['Samar Gill', 1], ['Imran Siddiqui', 1], ['Lakshya Rawat', 1], ['Harsh Vashisht', 1], ['Pranav Negi', 1], ['Aditya Bisht', 1],
  ]),
];

export const FEATURE_TEAMS = [
  squad('che', 'Kochi Sailors', 'KOC', '#4f9dff', [
    ['Ashwin Raman'], ['Karthik Selvan'], ['Pradeep Anand'], ['Joel Mathews'], ['Vignesh Iyer'],
    ['Surya Narayanan', 1], ['Dinesh Mani', 1], ['Rafiq Basha', 1], ['Gokul Sekar', 1], ['Naveen Pillai', 1], ['Arul Dass', 1],
  ]),
  squad('kol', 'Nagpur Meteors', 'NAG', '#f0a030', [
    ['Soumya Dutta'], ['Rik Banerjee'], ['Anik Sarkar'], ['Tanmoy Bose'], ['Wasim Mondal'],
    ['Debjit Roy', 1], ['Ishan Ghosh', 1], ['Sayan Paul', 1], ['Nilesh Saha', 1], ['Arka Mitra', 1], ['Subho Kundu', 1],
  ]),
];

/** The matches that never stop. `demo` is the one the API contract names; `feature` is paced for watching. */
export const MATCHES = [
  { id: 'demo', teams: DEMO_TEAMS, venue: 'Amber Road Oval, Jaipur' },
  { id: 'feature', teams: FEATURE_TEAMS, venue: 'Backwater Ground, Kochi' },
];
