-- Image chosen by the user to draw ratings instead of stars (Settings → Appearance).
ALTER TABLE "users" ADD COLUMN "rating_image_key" varchar(80);