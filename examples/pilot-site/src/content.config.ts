import { defineCollection, z } from 'astro:content';
import { glob } from 'astro/loaders';

// Pilot site for Kr8ors CMS tests: one collection per field shape the CMS must handle.
const seoPages = defineCollection({
  loader: glob({ pattern: '**/*.md', base: './src/content/seo-pages' }),
  schema: z.object({
    family: z.enum(['hub', 'wizytowka-temat', 'pozycjonowanie-lokalne-miasto', 'wizytowka-dla', 'pozycjonowanie-dla']),
    key: z.string().regex(/^[a-z0-9-]+$/),
    review: z.enum(['draft', 'approved']),
    row: z.string(),
    keyword: z.string(),
    title: z.string().max(70),
    description: z.string().max(170),
    label: z.string(),
    h1: z.string(),
    lead: z.string(),
    faq: z.array(z.object({ q: z.string(), a: z.string() })).min(2).max(8),
  }),
});

const blog = defineCollection({
  loader: glob({ pattern: '**/*.md', base: './src/content/blog' }),
  schema: ({ image }) =>
    z.object({
      title: z.string().max(80).describe('Tytuł wpisu'),
      description: z.string().max(170).describe('Krótki opis: widać go na liście wpisów i w Google'),
      pubDate: z.coerce.date().describe('Data publikacji'),
      cover: image().optional().describe('Zdjęcie główne'),
      coverAlt: z.string().optional().describe('Opis zdjęcia dla osób niewidomych'),
      tags: z.array(z.string()).default([]),
      draft: z.boolean().default(false).describe('Szkic: wpis nie pokaże się na stronie'),
    }),
});

const team = defineCollection({
  loader: glob({ pattern: '**/*.json', base: './src/content/team' }),
  schema: ({ image }) =>
    z.object({
      name: z.string().min(2),
      role: z.string(),
      photo: image(),
      order: z.number().int().min(1).max(99),
    }),
});

// Pages built from tiles (sections) the client can add, remove, move and edit in Studio.
const LINK = /^(\/[A-Za-z0-9\-._~/#?=&%]*|https:\/\/\S+)$/;

const pages = defineCollection({
  loader: glob({ pattern: '**/*.json', base: './src/content/pages' }),
  schema: ({ image }) => {
    const hero = z.object({
      type: z.literal('hero'),
      heading: z.string().min(1).max(80).describe('Nagłówek'),
      text: z.string().max(300).describe('Tekst pod nagłówkiem'),
      image: image().describe('Zdjęcie w tle'),
      buttonText: z.string().max(30).describe('Napis na przycisku'),
      buttonLink: z.string().max(200).regex(LINK).describe('Link przycisku: adres strony, np. /kontakt lub https://...'),
    }).describe('Baner główny');
    const textImage = z.object({
      type: z.literal('textImage'),
      heading: z.string().min(1).max(80).describe('Nagłówek'),
      text: z.string().max(1200).describe('Tekst'),
      image: image().describe('Zdjęcie'),
      imageSide: z.enum(['left', 'right']).default('right').describe('Strona zdjęcia'),
    }).describe('Tekst ze zdjęciem');
    const cards = z.object({
      type: z.literal('cards'),
      heading: z.string().min(1).max(80).describe('Nagłówek'),
      items: z.array(z.object({
        title: z.string().min(1).max(60).describe('Nazwa'),
        text: z.string().max(300).describe('Opis'),
        price: z.string().max(30).optional().describe('Cena'),
      })).min(1).max(6).describe('Karty'),
    }).describe('Karty oferty');
    const faq = z.object({
      type: z.literal('faq'),
      heading: z.string().min(1).max(80).describe('Nagłówek'),
      items: z.array(z.object({
        q: z.string().min(1).max(200).describe('Pytanie'),
        a: z.string().min(1).max(1000).describe('Odpowiedź'),
      })).min(1).max(10).describe('Pytania'),
    }).describe('Pytania i odpowiedzi');
    return z.object({
      title: z.string().max(70).describe('Tytuł strony: widać go w karcie przeglądarki i w Google'),
      description: z.string().max(170).describe('Opis strony: widać go w Google pod tytułem'),
      sections: z.array(z.discriminatedUnion('type', [hero, textImage, cards, faq])).min(1).max(20).describe('Kafelki strony'),
    });
  },
});

export const collections = { 'seo-pages': seoPages, blog, team, pages };
