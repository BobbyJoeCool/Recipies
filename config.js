// Settings for the "Add a recipe" page.
window.SITE_CONFIG = {
  // The Cloudflare Worker that emails submissions (see worker/ and the README).
  // When set, the page sends directly and asks for the family passcode.
  // Example: 'https://family-recipe-submit.<your-subdomain>.workers.dev'
  submitEndpoint: 'https://family-recipe-submit.bobbyjoecool.workers.dev',

  // Fallback when submitEndpoint is empty: opens the sender's own email app
  // addressed here. Visible in the page source, so use an alias.
  // Leave both empty and the page offers Copy/Download only.
  submitEmail: '',
};
