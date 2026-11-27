module.exports = {
  darkMode: 'class',
  content: ['./index.html', './js/app.js'],
  theme: {
    extend: {
      fontFamily: {fa: ['Vazirmatn', 'sans-serif'], en: ['Inter', 'sans-serif']},
      boxShadow: {
        serene: '0 10px 35px -12px rgba(15, 23, 42, 0.06)',
        'serene-dark': '0 12px 36px -12px rgba(0, 0, 0, 0.45)'
      }
    }
  }
};
