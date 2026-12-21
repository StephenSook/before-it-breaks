// Shared by both scan pages without loading the rest of the app copy on the web.
export const UNTRACED = {
  title: 'Addresses to check',
  why: [
    'We found this address but could not trace it to a request, so check it by hand.',
    'We found these addresses but could not trace them to requests, so check them by hand.',
  ],
} as const;
