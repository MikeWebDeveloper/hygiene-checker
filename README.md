# Hyper-Local Takeaway Hygiene Checker

A browser-only UK food hygiene checker built with Vite, React, and the Food Standards Agency Ratings API.

## Run

```bash
npm install
npm run dev
```

The app stores the last searched postcode, radius, and venue type in localStorage.

## Data Sources

- Food hygiene ratings: `https://api.ratings.food.gov.uk`
- Postcode coordinates: `https://api.postcodes.io`

The FSA API requires the `x-api-version: 2` request header.
