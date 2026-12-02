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

export const collections = { 'seo-pages': seoPages, blog, team };
