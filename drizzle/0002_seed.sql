-- Initial data: the common macro-category "Cibo" with its subcategories (docs/analisi.md, section 6.3),
-- plus the single-row settings tables. Names are i18n keys translated by the client.
INSERT INTO categories (id, parent_id, owner_id, name_key, slug, icon, sort_order)
VALUES (gen_random_uuid(), NULL, NULL, 'categories.cibo', 'cibo', 'ForkKnife', 0);
--> statement-breakpoint
INSERT INTO categories (id, parent_id, owner_id, name_key, slug, icon, sort_order)
SELECT gen_random_uuid(), c.id, NULL, v.name_key, v.slug, v.icon, v.sort_order
FROM categories c, (VALUES
  ('categories.ristorante', 'ristorante', 'ForkKnife', 1),
  ('categories.trattoria_osteria', 'trattoria-osteria', 'CookingPot', 2),
  ('categories.pizzeria', 'pizzeria', 'Pizza', 3),
  ('categories.pub', 'pub', 'BeerStein', 4),
  ('categories.bar_caffetteria', 'bar-caffetteria', 'Coffee', 5),
  ('categories.cocktail_bar', 'cocktail-bar', 'Martini', 6),
  ('categories.enoteca_wine_bar', 'enoteca-wine-bar', 'Wine', 7),
  ('categories.birreria_birrificio', 'birreria-birrificio', 'BeerBottle', 8),
  ('categories.pasticceria', 'pasticceria', 'Cake', 9),
  ('categories.gelateria', 'gelateria', 'IceCream', 10),
  ('categories.panificio_forno', 'panificio-forno', 'Bread', 11),
  ('categories.street_food', 'street-food', 'Truck', 12),
  ('categories.paninoteca', 'paninoteca', 'Hamburger', 13),
  ('categories.cucina_etnica', 'cucina-etnica', 'BowlFood', 14),
  ('categories.agriturismo', 'agriturismo', 'Barn', 15)
) AS v(name_key, slug, icon, sort_order)
WHERE c.slug = 'cibo' AND c.owner_id IS NULL;
--> statement-breakpoint
INSERT INTO backup_settings (id) VALUES (1) ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO app_settings (id) VALUES (1) ON CONFLICT DO NOTHING;
