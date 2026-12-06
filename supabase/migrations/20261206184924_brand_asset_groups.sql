-- Extend both existing enumerations together. Existing rows and their references remain valid.
alter table public.brand_deliverable_cards
  drop constraint brand_deliverable_cards_brand_kind_check,
  add constraint brand_deliverable_cards_brand_kind_check check (brand_kind in
    ('brand_statement','messaging_guide','tone_of_voice','mood_board','logo_suite','visual_identity_guide','color_type','brand_imagery','brand_graphics'));
alter table public.brand_asset_uses
  drop constraint brand_asset_uses_brand_kind_check,
  add constraint brand_asset_uses_brand_kind_check check (brand_kind in
    ('brand_statement','messaging_guide','tone_of_voice','mood_board','logo_suite','visual_identity_guide','color_type','brand_imagery','brand_graphics'));
