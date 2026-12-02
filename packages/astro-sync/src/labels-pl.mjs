// Default Polish labels for common field and collection names. A site can override any of them in
// cms/labels.pl.json; the generator writes the labels it used there so Kr8ors can correct them.
export const FIELD_LABELS = {
  title: 'Tytuł', description: 'Opis', pubDate: 'Data publikacji', date: 'Data', updatedDate: 'Data aktualizacji',
  cover: 'Zdjęcie główne', image: 'Zdjęcie', heroImage: 'Zdjęcie główne', photo: 'Zdjęcie', coverAlt: 'Opis zdjęcia',
  alt: 'Opis zdjęcia', tags: 'Tagi', category: 'Kategoria', categories: 'Kategorie', draft: 'Szkic', author: 'Autor',
  name: 'Nazwa', role: 'Funkcja', order: 'Kolejność', price: 'Cena', phone: 'Telefon', email: 'E-mail',
  address: 'Adres', city: 'Miasto', excerpt: 'Zajawka', summary: 'Podsumowanie', lead: 'Wstęp', h1: 'Nagłówek strony',
  body: 'Treść', faq: 'Pytania i odpowiedzi', q: 'Pytanie', a: 'Odpowiedź', question: 'Pytanie', answer: 'Odpowiedź',
  keyword: 'Fraza kluczowa', label: 'Nazwa w menu', key: 'Adres strony (końcówka)', slug: 'Adres strony',
  review: 'Status sprawdzenia', family: 'Rodzaj strony', row: 'Wiersz danych', link: 'Link', url: 'Adres URL',
  text: 'Tekst', subtitle: 'Podtytuł', featured: 'Wyróżniony', hours: 'Godziny otwarcia', gallery: 'Galeria',
};

export const COLLECTION_LABELS = {
  blog: 'Blog', posts: 'Wpisy', news: 'Aktualności', team: 'Zespół', services: 'Usługi', pages: 'Strony',
  faq: 'Pytania i odpowiedzi', testimonials: 'Opinie klientów', projects: 'Realizacje', products: 'Produkty',
  'seo-pages': 'Strony SEO', authors: 'Autorzy', events: 'Wydarzenia', gallery: 'Galeria',
};

/** "pubDate" / "cover_alt" / "seo-pages" -> "Pub date" / "Cover alt" / "Seo pages" as a last resort. */
export function humanize(name) {
  const words = name.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[-_]+/g, ' ').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

// Default Polish names for tile types; a `.describe()` on the union member wins over these.
export const TILE_LABELS = {
  hero: 'Baner główny', textImage: 'Tekst ze zdjęciem', cards: 'Karty oferty', faq: 'Pytania i odpowiedzi',
  gallery: 'Galeria', contact: 'Kontakt', hours: 'Godziny otwarcia',
};

// Icon keys Studio maps to its own inline SVGs.
export const TILE_ICONS = new Set(['hero', 'textImage', 'cards', 'faq']);
export const COLLECTION_ICONS = { pages: 'page', blog: 'post', team: 'people', 'seo-pages': 'search' };

// Polish labels for select values that read as code to an editor.
export const OPTION_LABELS = { left: 'Z lewej', right: 'Z prawej', center: 'Na środku' };
