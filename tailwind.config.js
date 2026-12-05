/** @type {import('tailwindcss').Config} */
module.exports = {
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        christmas: {
          red: '#D42426',
          green: '#165B33',
          gold: '#F8B229',
          dark: '#0A192F',
          frost: '#E0F2FE'
        }
      }
    },
  },
  plugins: [],
};
