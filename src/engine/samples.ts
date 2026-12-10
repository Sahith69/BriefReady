export interface SampleRequest {
  id: string;
  label: string;
  requestText: string;
  suggestedReply?: string;
}

export const SAMPLE_REQUESTS: SampleRequest[] = [
  {
    id: 'worked-example',
    label: 'Vague + Exclusion + Friday Cap',
    requestText:
      "Build a modern website quickly. We don't need a blog. No later than Friday.",
    suggestedReply:
      "Sounds good. Let's launch on May 22 with 4 pages (Home, About, Services, Contact). We will send all text and photos, and actually let's include a blog.",
  },
  {
    id: 'messy-bullet-email',
    label: 'Bullet Email + Phase 2 + Passive Owner',
    requestText: [
      'Hi, hope you are well.',
      'We need an online store website for our local bakery:',
      '- Home, Menu, and Contact pages',
      '- Online payments and 24/7 chat support',
      '- Booking calendar in phase 2',
      'Photos will be uploaded.',
      'Our logo might change later.',
      'Launch by June 10 with final sign-off on your staging link.',
    ].join('\n'),
    suggestedReply:
      'We will provide the photos and logo by June 2.',
  },
  {
    id: 'repeated-traps',
    label: 'Repeated Phrase + "Not Only"',
    requestText:
      'Need a simple website with not only a blog, also a gallery. Send initial draft by Friday and final site by Friday.',
    suggestedReply: 'Let us confirm May 29 for the final site.',
  },
];
