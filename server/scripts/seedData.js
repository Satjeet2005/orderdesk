// Demo-only data. Everything here is FICTIONAL: businesses, people and numbers.
// The password is public on purpose (shown on the login page).
export const DEMO_PASSWORD = 'Demo@1234';

export const DEMO_AGENCY = { name: 'Demo Growth Agency', slug: 'demo-growth-agency' };

export const DEMO_BUSINESSES = [
  {
    key: 'northstar',
    name: 'Northstar Realty',
    vertical: 'real_estate',
    city: 'Mohali',
    serviceAreas: ['Sector 70', 'Sector 79', 'Kharar', 'Zirakpur'],
    website: 'https://northstar-realty.example',
    tone: 'friendly',
    whatsappDisplayNumber: '+910000000001',
    knowledge:
      'Northstar Realty is a fictional property dealer in Mohali. Office hours: 10 am to 7 pm, Monday to Saturday. ' +
      'We list 2 and 3 BHK flats in Sector 70 and Sector 79, and plots in Kharar. Site visits are free and ' +
      'can be booked by phone or WhatsApp. Prices are shared by our team after we know your requirement.',
  },
  {
    key: 'brightsmile',
    name: 'Brightsmile Dental',
    vertical: 'clinic',
    city: 'Chandigarh',
    serviceAreas: ['Sector 17', 'Sector 22', 'Sector 35'],
    website: 'https://brightsmile-dental.example',
    tone: 'formal',
    whatsappDisplayNumber: '+910000000002',
    knowledge:
      'Brightsmile Dental is a fictional clinic in Sector 35, Chandigarh. Open 9 am to 6 pm, Monday to Saturday. ' +
      'Services: check-ups, cleaning, fillings, root canal, braces and whitening. The first consultation is free.',
  },
  {
    key: 'summit',
    name: 'Summit Coaching',
    vertical: 'coaching',
    city: 'Panchkula',
    serviceAreas: ['Sector 20', 'Sector 11', 'Zirakpur'],
    website: 'https://summit-coaching.example',
    tone: 'friendly',
    whatsappDisplayNumber: '+910000000003',
    knowledge:
      'Summit Coaching is a fictional coaching institute in Sector 20, Panchkula. Classes for grades 9 to 12 in ' +
      'maths, physics and chemistry, plus a JEE foundation batch. A free demo class is available every Saturday.',
  },
];

// `business` is the key of one of DEMO_BUSINESSES; admins belong to the agency only.
export const DEMO_USERS = [
  { name: 'Demo Admin', email: 'admin@jawab.demo', role: 'agency_admin' },
  { name: 'Demo Owner', email: 'owner@jawab.demo', role: 'business_owner', business: 'northstar' },
  { name: 'Demo Staff', email: 'staff@jawab.demo', role: 'business_staff', business: 'northstar' },
  {
    name: 'Brightsmile Owner',
    email: 'owner.brightsmile@jawab.demo',
    role: 'business_owner',
    business: 'brightsmile',
  },
  {
    name: 'Summit Owner',
    email: 'owner.summit@jawab.demo',
    role: 'business_owner',
    business: 'summit',
  },
];
