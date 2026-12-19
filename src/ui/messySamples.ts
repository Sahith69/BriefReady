export interface MessySample {
  id: string;
  label: string;
  text: string;
  hint: string;
}

export const MESSY_SAMPLES: readonly MessySample[] = [
  {
    id: 'whatsapp',
    label: 'WhatsApp run-on',
    text: 'Hey need a simple bakery website with photo gallery contact form and online ordering no blog and no live chat budget ₹40,000 target 15 Jan 2027 maybe add loyalty points later',
    hint: 'Extracts deliverables, exclusions, budget & date from unpunctuated chat',
  },
  {
    id: 'email',
    label: 'Email brief',
    text: 'Subject: Redesign scope\n\nHi,\nWe want a clean, modern portfolio site to sell drawings and prints. Skip user accounts and ecommerce checkout for now. Budget is $3,000 max and launch within 6 weeks.',
    hint: 'Shows selling-intent follow-ups, voice-note budget cap, and exclusions',
  },
  {
    id: 'hinglish',
    label: 'Hinglish chat',
    text: 'Bro ek simple website chahiye jaha log photos dekh sake aur order daal sake. Popup aur heavy slow site bilkul nhi chahiye. Blog ka samajh nhi aa rha, jaruri hai kya? 3-4 mahine baad online payment gateway add kar lenge.',
    hint: 'Demonstrates fail-closed Hinglish banner & deferral preservation',
  },
  {
    id: 'creep',
    label: 'Scope-creep demo',
    text: 'Build a 4-page coaching website with batch timings, results, faculty info and contact form. No online payments, no blog. Budget ₹25,000, launch 20 Jan 2027.',
    hint: 'Lock v1 in Baseline & Diff, then paste: "Also add a mobile app and shift launch to 28 Jan"',
  },
];
