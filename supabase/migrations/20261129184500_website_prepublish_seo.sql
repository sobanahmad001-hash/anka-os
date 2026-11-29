-- Existing bindings reference stable phase keys.
create or replace function private.project_stage_phase_catalog() returns jsonb
language sql immutable set search_path='' as $catalog$
select '
[
  {
    "key": "branding.brief",
    "track": "branding",
    "label": "Business brief",
    "position": 1
  },
  {
    "key": "branding.positioning",
    "track": "branding",
    "label": "Brand positioning and statement",
    "position": 2
  },
  {
    "key": "branding.services",
    "track": "branding",
    "label": "Product and service structure",
    "position": 3
  },
  {
    "key": "branding.identity",
    "track": "branding",
    "label": "Messaging and visual identity",
    "position": 4
  },
  {
    "key": "website.goals",
    "track": "website",
    "label": "Goals and audience",
    "position": 5
  },
  {
    "key": "website.keywords",
    "track": "website",
    "label": "Keyword research and search intent",
    "position": 6
  },
  {
    "key": "website.sitemap",
    "track": "website",
    "label": "Sitemap and keyword-to-page mapping",
    "position": 7
  },
  {
    "key": "website.content",
    "track": "website",
    "label": "Page content",
    "position": 8
  },
  {
    "key": "website.design",
    "track": "website",
    "label": "Design",
    "position": 9
  },
  {
    "key": "website.build",
    "track": "website",
    "label": "Build",
    "position": 10
  },
  {
    "key": "website.qa",
    "track": "website",
    "label": "QA",
    "position": 11
  },
  {
    "key": "website.seo_review",
    "track": "website",
    "label": "On-page and technical SEO",
    "position": 12
  },
  {
    "key": "website.publish",
    "track": "website",
    "label": "Publish",
    "position": 13
  },
  {
    "key": "website.marketing_ready",
    "track": "website",
    "label": "Ready for marketing",
    "position": 14
  },
  {
    "key": "marketing.goals",
    "track": "marketing",
    "label": "Goals and baseline",
    "position": 15
  },
  {
    "key": "marketing.opportunities",
    "track": "marketing",
    "label": "Audience and keyword opportunities",
    "position": 16
  },
  {
    "key": "marketing.plan",
    "track": "marketing",
    "label": "Campaign and content plan",
    "position": 17
  },
  {
    "key": "marketing.assets",
    "track": "marketing",
    "label": "Create assets",
    "position": 18
  },
  {
    "key": "marketing.review",
    "track": "marketing",
    "label": "Review",
    "position": 19
  },
  {
    "key": "marketing.launch",
    "track": "marketing",
    "label": "Launch",
    "position": 20
  },
  {
    "key": "marketing.measure",
    "track": "marketing",
    "label": "Measure",
    "position": 21
  },
  {
    "key": "marketing.improve",
    "track": "marketing",
    "label": "Improve and next cycle",
    "position": 22
  }
]
'::jsonb;
$catalog$;
