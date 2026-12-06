"""Registry of interactive visited-map tool specifications served under /tools."""

from app.core.map_tools_data import (
    COUNTRIES_228,
    COUNTRY_STORAGE_KEY,
    TOOLS_UPDATED,
    US_DESTINATIONS,
    US_STATES_STORAGE_KEY,
    DenominatorMode,
    MapToolSpec,
    _codes,
    _countries_where,
    _faq,
    _region_modes,
    _un_only,
)

# ---------------------------------------------------------------------------
# Tools
# ---------------------------------------------------------------------------

_EUROPE = _countries_where(region="Europe")
_ASIA = _countries_where(region="Asia")
_AFRICA = _countries_where(region="Africa")
_CARIBBEAN = _countries_where(subregion="Caribbean")
_SOUTH_AMERICA = _countries_where(subregion="South America")
_CENTRAL_AMERICA = _countries_where(subregion="Central America")
_OCEANIA = _countries_where(region="Oceania")

_SAVED_IN_BROWSER = (
    "Your selections are saved in this browser's local storage, so the map is"
    " still there when you come back on the same device. Nothing is uploaded and"
    " there is no account."
)

COUNTRIES_TOOL = MapToolSpec(
    slug="countries-visited-map",
    name="Countries Visited Map",
    short_name="World",
    seo_title="Countries Visited Map: Free Interactive World Map",
    meta_description=(
        "Click the countries you've visited on a free interactive world map. Count"
        " all 228 countries and territories or the 195 UN states, then save a PNG."
    ),
    hero_eyebrow="Free interactive world map",
    hero_subtitle=(
        "Click every country you have been to. Your map counts against all 228"
        " countries and territories Atlasi tracks, or the 195 UN countries, and"
        " saves in this browser as you go."
    ),
    dataset_kind="world",
    view_box="0 0 960 500",
    dot_radius=2.0,
    destinations=COUNTRIES_228,
    modes=(
        DenominatorMode(
            id="atlasi228",
            label="228 Countries & Territories",
            short_label="228",
            description=(
                "Every destination in the Atlasi passport: UN members and"
                " observers, disputed states, territories and the UK nations."
            ),
            codes=_codes(COUNTRIES_228),
        ),
        DenominatorMode(
            id="un195",
            label="195 UN Countries",
            short_label="195 UN",
            description=(
                "The 193 UN member states plus the two observer states, Vatican"
                " City and Palestine."
            ),
            codes=_codes(_un_only(COUNTRIES_228)),
        ),
    ),
    default_mode_id="atlasi228",
    storage_key=COUNTRY_STORAGE_KEY,
    updated=TOOLS_UPDATED,
    cta_headline="Turn this map into a passport you keep",
    cta_body=(
        "Atlasi stamps every country you visit in a passport grid, builds trips"
        " from the GPS data in your camera roll, and keeps the restaurants, stays"
        " and sights from each one. Free on iPhone."
    ),
    cta_location="tool_countries_visited_map_cta",
    intro_paragraphs=(
        "A visited countries map turns a vague sense of having been around into a"
        " number and a picture. Click a country once to mark it visited, switch to"
        " Want to Go to plan the next trip, and the counter, percentage and rarest"
        " stamp update as you go. Places that vanish on most world maps, from"
        " Monaco and Malta to Tuvalu and the Faroe Islands, get their own"
        " clickable dot, so nothing is left off.",
        "There is no single official answer to how many countries exist, so the"
        " map lets you pick the denominator. The 195 UN count is the usual"
        " benchmark for every country in the world. The 228 count is what Atlasi"
        " uses in its passport grid: it adds places with their own border stamp,"
        " currency or identity, such as Taiwan, Kosovo, Hong Kong, Puerto Rico,"
        " Greenland and Scotland.",
    ),
    counting_note=(
        "The 195 UN countries are the 193 member states plus the two observer"
        " states, Vatican City and Palestine. Atlasi's 228 adds 3 disputed states,"
        " 23 dependent territories, 3 special regions (Hong Kong, Macau and"
        " Zanzibar), Scotland, Wales and Northern Ireland as stamps of their own"
        " beside the United Kingdom, and Antarctica. Whether a visit counts is up"
        " to you; most travelers count a country once they have left the airport."
    ),
    faqs=(
        _faq(
            "How many countries are there in the world?",
            "The most common answer is 195: the 193 UN member states plus the two"
            " UN observer states, Vatican City and Palestine. Atlasi tracks 228"
            " because it also counts disputed states like Taiwan and Kosovo,"
            " territories like Puerto Rico and Greenland, and places such as Hong"
            " Kong and Scotland that most travelers treat as separate stamps."
            " Switch between both counts with the toggle above the map.",
        ),
        _faq(
            "Does a layover count as visiting a country?",
            "Most travelers say no: a connection where you never pass immigration"
            " does not count. If you leave the airport, even for a few hours, most"
            " people count it. The map does not enforce a rule, so mark whatever"
            " you are comfortable defending.",
        ),
        _faq(
            "Is my map saved, and is it private?",
            f"{_SAVED_IN_BROWSER} Copy Link puts your countries in the URL, so"
            " share it only with people you want to see your map.",
        ),
        _faq(
            "How do I download or share my map?",
            "Download PNG saves a 1600 x 1040 image of your map with your visited"
            " count and percentage, sized for a story or a group chat. Copy Link"
            " creates a URL that reopens this exact map, including your Want to Go"
            " list and the count you chose.",
        ),
        _faq(
            "How do I keep my travel map on my phone?",
            "Atlasi is a free iPhone app with a passport grid of all 228 countries"
            " and territories. It builds trips from the photos already in your"
            " camera roll and logs the places, food and stays from each one. This"
            " web map is a quick standalone tool; the app keeps everything in sync"
            " across your Apple devices.",
        ),
    ),
    related_tool_slugs=(
        "us-states-visited-map",
        "europe-countries-visited-map",
        "asia-countries-visited-map",
        "africa-countries-visited-map",
    ),
    related_blog_slugs=(
        "how-many-countries-are-there",
        "does-a-layover-count-as-visiting-a-country",
        "best-apps-to-track-countries-visited",
    ),
    is_flagship=True,
)

_US_STATES = tuple(item for item in US_DESTINATIONS if item.recognition == "state")

US_STATES_TOOL = MapToolSpec(
    slug="us-states-visited-map",
    name="US States Visited Map",
    short_name="US States",
    seo_title="US States Visited Map: Free Interactive Map",
    meta_description=(
        "Color in the US states you've visited on a free interactive map. Count all"
        " 50 states or add DC and 5 territories, see your regions, and download a"
        " PNG."
    ),
    hero_eyebrow="Free interactive US map",
    hero_subtitle=(
        "Click every state you have visited. Count the classic 50, or switch on DC,"
        " Puerto Rico, the US Virgin Islands, Guam, American Samoa and the"
        " Northern Mariana Islands for the full 56."
    ),
    dataset_kind="us-states",
    view_box="0 0 960 600",
    dot_radius=6.0,
    destinations=US_DESTINATIONS,
    modes=(
        DenominatorMode(
            id="states50",
            label="50 US States",
            short_label="50 States",
            description="The 50 states, grouped by US Census Bureau region.",
            codes=_codes(_US_STATES),
        ),
        DenominatorMode(
            id="states56",
            label="50 States + DC & Territories",
            short_label="56",
            description=(
                "The 50 states plus Washington, DC and the five inhabited US"
                " territories."
            ),
            codes=_codes(US_DESTINATIONS),
        ),
    ),
    default_mode_id="states50",
    storage_key=US_STATES_STORAGE_KEY,
    updated=TOOLS_UPDATED,
    cta_headline="Keep the places, not just the states",
    cta_body=(
        "Atlasi tracks all 228 countries and territories and saves the individual"
        " places inside each trip, from a diner in Tennessee to a trailhead in"
        " Utah, built straight from your camera roll. It does not keep a state"
        " checklist; this free map is for that."
    ),
    cta_location="tool_us_states_visited_map_cta",
    intro_paragraphs=(
        "Visiting all 50 states is one of the most popular American travel goals,"
        " and a states visited map is the quickest way to see how close you are."
        " Click a state to mark it visited, switch to Want to Go for road trips"
        " you are planning, and the counter tracks your total, your percentage and"
        " how many of the four Census regions you have reached.",
        "Washington, DC and the five inhabited territories are not states, but"
        " plenty of travelers count them anyway. Turn on 50 States + DC &"
        " Territories to add them as clickable markers. Alaska and Hawaii are"
        " drawn as insets at a smaller scale than the lower 48, as on most US"
        " maps.",
    ),
    counting_note=(
        "The 50 states are grouped into the four US Census Bureau regions:"
        " Northeast, Midwest, South and West. The 56 count adds the District of"
        " Columbia and the five inhabited territories: Puerto Rico, the US Virgin"
        " Islands, Guam, American Samoa and the Northern Mariana Islands. The most"
        " common rule is that a state counts once you have spent time outside the"
        " airport."
    ),
    faqs=(
        _faq(
            "What counts as visiting a state?",
            "There is no official rule. The most common standard is that you set"
            " foot in the state outside an airport: a connecting flight does not"
            " count, while a meal or a night there does. Some travelers only count"
            " states where they slept or spent a full day. Pick a rule and apply it"
            " consistently so your total means something.",
        ),
        _faq(
            "Does Washington, DC count as a state?",
            "No. DC is a federal district, not a state, so the classic 50 count"
            " leaves it out. Many travelers still track it, which is why the 50"
            " States + DC & Territories mode adds it alongside Puerto Rico, the US"
            " Virgin Islands, Guam, American Samoa and the Northern Mariana"
            " Islands.",
        ),
        _faq(
            "What are the four US regions on the counter?",
            "They are the four US Census Bureau regions: Northeast (9 states),"
            " Midwest (12), South (16) and West (13). The counter shows how many"
            " regions you have visited at least one state in, a quick way to see"
            " whether your travel leans to one coast or covers the whole country.",
        ),
        _faq(
            "Can I track US states in the Atlasi app?",
            "Not as a state checklist. Atlasi tracks the 228 countries and"
            " territories you have visited, and inside a US trip it saves the"
            " individual places you went: restaurants, national parks, hotels and"
            " sights, each pinned on a map. Use this free map for your state count"
            " and Atlasi for the trips themselves.",
        ),
        _faq(
            "Is my US map saved?",
            f"{_SAVED_IN_BROWSER} Copy Link puts your states in the URL so you can"
            " reopen the map elsewhere or share it with friends.",
        ),
    ),
    related_tool_slugs=(
        "countries-visited-map",
        "caribbean-islands-visited-map",
        "central-america-countries-visited-map",
    ),
    related_blog_slugs=(
        "how-to-track-countries-youve-visited",
        "best-digital-scratch-off-map-apps",
        "how-to-rebuild-travel-history-from-iphone-photos",
    ),
    is_flagship=True,
)

EUROPE_TOOL = MapToolSpec(
    slug="europe-countries-visited-map",
    name="Europe Countries Visited Map",
    short_name="Europe",
    seo_title="Europe Countries Visited Map: Free Interactive Map",
    meta_description=(
        "Mark the European countries you've visited on a free interactive map."
        " Count 44 UN countries or all 51 destinations, including Kosovo and"
        " Gibraltar."
    ),
    hero_eyebrow="Free interactive Europe map",
    hero_subtitle=(
        "Click the countries you have been to across Europe, from Iceland to"
        " Russia. Count the 44 UN countries or all 51 destinations Atlasi tracks,"
        " including Kosovo, the Faroe Islands and Scotland."
    ),
    dataset_kind="world",
    view_box="410 30 189 121",
    dot_radius=1.2,
    destinations=_EUROPE,
    modes=_region_modes(_EUROPE),
    default_mode_id="all",
    storage_key=COUNTRY_STORAGE_KEY,
    updated=TOOLS_UPDATED,
    cta_headline="Collect every European stamp",
    cta_body=(
        "Atlasi turns each country you visit into a passport stamp and rebuilds"
        " your rail summer or city breaks from the photos already on your phone,"
        " with every cafe, museum and stay saved. Free on iPhone."
    ),
    cta_location="tool_europe_map_cta",
    intro_paragraphs=(
        "Europe packs more countries into a short train ride than anywhere else,"
        " which makes it the continent where a visited map fills fastest and where"
        " the count gets argued about most. Click a country to mark it visited,"
        " use Want to Go for the next trip, and the microstates (Andorra,"
        " Liechtenstein, Monaco, San Marino and Vatican City) get their own dots so"
        " they are easy to tap.",
        "Your selections are shared with the world map on this site, so countries"
        " you mark here show up there too. Atlasi groups Russia with Europe, and"
        " Turkey and Cyprus with the Middle East, which is why those two appear on"
        " the Asia map instead.",
    ),
    counting_note=(
        "The 44 UN countries are the 43 European UN member states plus Vatican"
        " City, a UN observer. Atlasi's 51 adds Kosovo, the Faroe Islands,"
        " Gibraltar, the Isle of Man, and Scotland, Wales and Northern Ireland as"
        " stamps of their own beside the United Kingdom."
    ),
    faqs=(
        _faq(
            "How many countries are in Europe?",
            "It depends on where you draw the line. Atlasi counts 44 UN countries"
            " in Europe: 43 member states plus Vatican City. Add Kosovo, the Faroe"
            " Islands, Gibraltar, the Isle of Man, Scotland, Wales and Northern"
            " Ireland and you get the 51 destinations on this map. Turkey, Cyprus"
            " and the Caucasus countries are grouped with Asia.",
        ),
        _faq(
            "Is Turkey in Europe or Asia on this map?",
            "Turkey straddles both, with part of Istanbul on the European side, but"
            " most of its territory is in Asia. Atlasi groups it with the Middle"
            " East, along with Cyprus, so you will find both on the Asia map."
            " Russia, which also spans two continents, is counted in Europe.",
        ),
        _faq(
            "Do Scotland, Wales and Northern Ireland count separately?",
            "In Atlasi they do. Many travelers treat them as separate stamps"
            " because each has its own national identity and sports teams, and"
            " Scotland and Northern Ireland print their own banknotes. Mark the"
            " United Kingdom for England and add the others as you visit them, or"
            " switch to the 44 UN count to count the UK once.",
        ),
        _faq(
            "Are Kosovo and Gibraltar countries?",
            "Kosovo declared independence in 2008 and is recognized by more than"
            " 100 UN member states, but it is not a UN member. Gibraltar is a"
            " British Overseas Territory. Both have their own border crossings and"
            " feel distinct to visit, so Atlasi tracks them as destinations. They"
            " count in the 51 total but not the 44 UN total.",
        ),
        _faq(
            "Will my Europe map show up on the world map?",
            "Yes. This map and the world map share the same saved list in your"
            " browser, so marking France here marks it there too. The same goes"
            " for the Asia, Africa, Caribbean, Americas and Oceania maps.",
        ),
    ),
    related_tool_slugs=(
        "countries-visited-map",
        "asia-countries-visited-map",
        "africa-countries-visited-map",
    ),
    related_blog_slugs=(
        "how-many-countries-are-there",
        "how-to-track-countries-youve-visited",
        "best-apps-to-track-countries-visited",
    ),
    is_flagship=False,
)

ASIA_TOOL = MapToolSpec(
    slug="asia-countries-visited-map",
    name="Asia Countries Visited Map",
    short_name="Asia",
    seo_title="Asia Countries Visited Map: Free Interactive Map",
    meta_description=(
        "Mark the Asian countries you've visited, from Turkey to Japan, on a free"
        " interactive map. Count 48 UN countries or all 52, including Taiwan and"
        " Hong Kong."
    ),
    hero_eyebrow="Free interactive Asia map",
    hero_subtitle=(
        "Click every country you have visited across Asia and the Middle East."
        " Count the 48 UN countries or all 52 destinations Atlasi tracks, with"
        " Taiwan, Hong Kong and Macau counted on their own."
    ),
    dataset_kind="world",
    view_box="530 69 334 225",
    dot_radius=2.0,
    destinations=_ASIA,
    modes=_region_modes(_ASIA),
    default_mode_id="all",
    storage_key=COUNTRY_STORAGE_KEY,
    updated=TOOLS_UPDATED,
    cta_headline="Keep the street food, not just the stamp",
    cta_body=(
        "Atlasi saves every country as a passport stamp and keeps the noodle"
        " stalls, temples and guesthouses inside each trip, built automatically"
        " from the photos in your camera roll. Free on iPhone."
    ),
    cta_location="tool_asia_map_cta",
    intro_paragraphs=(
        "Asia is the largest continent by area and population, and it holds"
        " several travel worlds at once: the Middle East, the Caucasus and Central"
        " Asia, South Asia, and East and Southeast Asia. The checklist is grouped"
        " by those subregions, so you can see at a glance whether your travel has"
        " stuck to the Southeast Asia backpacker loop or reached the Stans.",
        "Singapore, Bahrain, the Maldives, Hong Kong and Macau are too small to"
        " draw as shapes at this scale, so each gets a clickable dot. Everything"
        " you mark here is shared with the world map, so your totals stay in step"
        " across both.",
    ),
    counting_note=(
        "The 48 UN countries are 47 UN member states plus Palestine, a UN"
        " observer. The 52 total adds Taiwan, Northern Cyprus, Hong Kong and"
        " Macau. Atlasi places Turkey, Cyprus, Georgia, Armenia and Azerbaijan in"
        " Asia and Russia in Europe."
    ),
    faqs=(
        _faq(
            "How many countries are in Asia?",
            "Atlasi counts 48 UN countries in Asia: 47 member states plus"
            " Palestine, a UN observer. Adding Taiwan, Northern Cyprus, Hong Kong"
            " and Macau gives the 52 destinations on this map. Other lists land"
            " anywhere from 48 to 51, depending on whether they include Turkey,"
            " Cyprus, Russia and the Caucasus.",
        ),
        _faq(
            "Do Hong Kong and Macau count as separate countries?",
            "They are special administrative regions of China, not countries. They"
            " keep their own borders, currencies and passport stamps, though, so"
            " most travelers count them separately and Atlasi does too. Switch to"
            " the 48 UN count to leave them out.",
        ),
        _faq(
            "Is Taiwan counted as a country?",
            "Taiwan governs itself with its own passport, currency and border"
            " controls, but it is not a UN member and its status is disputed."
            " Atlasi tracks it as its own destination, counted in the 52 total but"
            " not the 48 UN total.",
        ),
        _faq(
            "Why are Georgia, Armenia and Azerbaijan on the Asia map?",
            "The Caucasus sits on the boundary between Europe and Asia, and lists"
            " put it on either side. Atlasi groups these three with Central Asia,"
            " alongside Kazakhstan and Uzbekistan, while Russia sits on the Europe"
            " map. Your selections are shared across maps, so nothing is lost"
            " either way.",
        ),
    ),
    related_tool_slugs=(
        "countries-visited-map",
        "europe-countries-visited-map",
        "oceania-countries-visited-map",
    ),
    related_blog_slugs=(
        "how-many-countries-are-there",
        "best-apps-that-track-countries-from-photos",
        "best-travel-tracking-apps-2026",
    ),
    is_flagship=False,
)

AFRICA_TOOL = MapToolSpec(
    slug="africa-countries-visited-map",
    name="Africa Countries Visited Map",
    short_name="Africa",
    seo_title="Africa Countries Visited Map: Free Interactive Map",
    meta_description=(
        "Mark the African countries you've visited on a free interactive map."
        " Count all 54 UN countries or 55 with Zanzibar, then download your map as"
        " a PNG."
    ),
    hero_eyebrow="Free interactive Africa map",
    hero_subtitle=(
        "Click the countries you have visited across Africa, from Morocco to"
        " South Africa. Count the 54 UN countries, or 55 with Zanzibar, and see"
        " your rarest stamp."
    ),
    dataset_kind="world",
    view_box="404 127 239 239",
    dot_radius=1.6,
    destinations=_AFRICA,
    modes=_region_modes(_AFRICA),
    default_mode_id="all",
    storage_key=COUNTRY_STORAGE_KEY,
    updated=TOOLS_UPDATED,
    cta_headline="Make every rare stamp count",
    cta_body=(
        "Atlasi keeps a passport grid of every country you visit, ranks your"
        " rarest stamps, and rebuilds safaris and overland trips from the GPS data"
        " in your photos. Free on iPhone."
    ),
    cta_location="tool_africa_map_cta",
    intro_paragraphs=(
        "Africa has more countries than any other continent, and many of them rank"
        " among the least visited in the world, which makes every new stamp count."
        " The checklist is grouped into North, West & Central, East and Southern"
        " Africa, and the Rarest Stamp counter highlights the hardest country you"
        " have reached.",
        "Island nations such as Cape Verde, Sao Tome and Principe, Comoros,"
        " Mauritius and Seychelles get clickable dots, since they are too small to"
        " draw at this scale. Western Sahara is shown in a muted color because its"
        " status is disputed and Atlasi does not track it as a separate"
        " destination.",
    ),
    counting_note=(
        "Africa has 54 UN member states. Atlasi adds Zanzibar, a semi-autonomous"
        " region of Tanzania with its own government, for a total of 55."
        " Somaliland is counted as part of Somalia, and Western Sahara is not"
        " tracked separately."
    ),
    faqs=(
        _faq(
            "How many countries are in Africa?",
            "Africa has 54 UN member states, the most of any continent. The African"
            " Union also recognizes the Sahrawi Republic in Western Sahara, which"
            " brings its count to 55. Atlasi's 55 is different: it adds Zanzibar,"
            " which most travelers treat as a trip of its own, and does not track"
            " Western Sahara separately.",
        ),
        _faq(
            "Which African countries are the hardest to visit?",
            "Atlasi rates Eritrea, Somalia, South Sudan, the Central African"
            " Republic and Chad as the rarest stamps on the continent, because of"
            " visa difficulty, security and very low visitor numbers. The Rarest"
            " Stamp counter above the map shows the highest-rated country you have"
            " marked.",
        ),
        _faq(
            "Why is Zanzibar listed separately from Tanzania?",
            "Zanzibar is a semi-autonomous part of Tanzania with its own president"
            " and government, and arriving visitors show their passports again even"
            " when coming from the mainland. A Zanzibar beach trip feels distinct"
            " from a mainland safari, so Atlasi tracks it on its own. Use the 54 UN"
            " count to leave it out.",
        ),
        _faq(
            "Is my Africa map shared with the world map?",
            "Yes. Every regional map on this site saves to the same list in your"
            " browser as the world map, so a country you mark here appears on the"
            " world map and counts toward your overall total and Traveler Rank.",
        ),
    ),
    related_tool_slugs=(
        "countries-visited-map",
        "europe-countries-visited-map",
        "asia-countries-visited-map",
    ),
    related_blog_slugs=(
        "how-many-countries-are-there",
        "how-to-track-countries-youve-visited",
        "best-been-app-alternatives",
    ),
    is_flagship=False,
)

CARIBBEAN_TOOL = MapToolSpec(
    slug="caribbean-islands-visited-map",
    name="Caribbean Islands Visited Map",
    short_name="Caribbean",
    seo_title="Caribbean Islands Visited Map: Free Interactive Map",
    meta_description=(
        "Mark the Caribbean islands you've visited on a free interactive map. Count"
        " 13 island nations or all 25 destinations, including Aruba and Puerto"
        " Rico."
    ),
    hero_eyebrow="Free interactive Caribbean map",
    hero_subtitle=(
        "Click every island you have visited, from Cuba and Jamaica to Aruba and"
        " Barbados. Count the 13 independent island nations or all 25 Caribbean"
        " destinations Atlasi tracks."
    ),
    dataset_kind="world",
    view_box="259 165 70 59",
    dot_radius=0.6,
    destinations=_CARIBBEAN,
    modes=_region_modes(_CARIBBEAN),
    default_mode_id="all",
    storage_key=COUNTRY_STORAGE_KEY,
    updated=TOOLS_UPDATED,
    cta_headline="Save every island, beach and rum shack",
    cta_body=(
        "Atlasi stamps each island you visit, from Aruba to Anguilla, and pulls"
        " the beaches, restaurants and stays from your cruise or island-hopping"
        " photos into one trip. Free on iPhone."
    ),
    cta_location="tool_caribbean_map_cta",
    intro_paragraphs=(
        "Most Caribbean islands are too small for a regular world map, so this one"
        " zooms in and gives each island its own clickable dot. That matters here"
        " more than anywhere: a single cruise can add four or five islands, and"
        " the Lesser Antilles alone hold a dozen destinations within a few hundred"
        " miles.",
        "Almost half of the Caribbean destinations are territories rather than"
        " independent countries: Puerto Rico and the US Virgin Islands, the"
        " British Virgin Islands and the Cayman Islands, French Guadeloupe and"
        " Martinique, Dutch Aruba and Curacao. Count them all with the 25 total,"
        " or switch to the 13 independent nations.",
    ),
    counting_note=(
        "The 13 Caribbean nations are the independent UN member states. The 25"
        " total adds 12 territories: Anguilla, Aruba, the British Virgin Islands,"
        " the Cayman Islands, Curacao, Guadeloupe, Martinique, Puerto Rico, St."
        " Barts, Saint Martin, Turks and Caicos and the US Virgin Islands. Bermuda"
        " is grouped with North America."
    ),
    faqs=(
        _faq(
            "How many Caribbean countries are there?",
            "There are 13 independent island nations in the Caribbean, from Cuba,"
            " the largest, to Saint Kitts and Nevis, the smallest. Add the"
            " territories governed by the US, UK, France and the Netherlands and"
            " Atlasi tracks 25 Caribbean destinations. Belize, Guyana and Suriname"
            " have Caribbean ties but are mapped with Central and South America.",
        ),
        _faq(
            "Does a cruise stop count as visiting an island?",
            "For most travelers it does if you got off the ship. A few hours ashore"
            " in Nassau or Charlotte Amalie is still a visit, while staying on"
            " board is not. The map does not enforce a rule, so count whatever you"
            " consider a real visit and apply it consistently.",
        ),
        _faq(
            "Is Puerto Rico a country?",
            "No. Puerto Rico is a US territory, and its residents are US citizens."
            " It has its own culture, flag and Olympic team, though, so travelers"
            " usually count it as a destination of its own. It appears in the 25"
            " total and on the US states map, but not in the 13 independent"
            " nations.",
        ),
        _faq(
            "Are the Bahamas and Turks and Caicos in the Caribbean?",
            "Geographically both sit in the Atlantic, north of the Caribbean Sea,"
            " but they are almost always grouped with the Caribbean, and Atlasi"
            " does the same. Bermuda, much farther north, is grouped with North"
            " America.",
        ),
        _faq(
            "Why do some island dots overlap?",
            "Because the islands really are that close. Saint Martin and St. Barts"
            " sit a few miles apart with Anguilla just to the north, so their dots"
            " touch even at this zoom. Use the checklist below the map to tick off"
            " any island that is hard to tap.",
        ),
    ),
    related_tool_slugs=(
        "countries-visited-map",
        "central-america-countries-visited-map",
        "south-america-countries-visited-map",
        "us-states-visited-map",
    ),
    related_blog_slugs=(
        "how-to-track-countries-youve-visited",
        "does-a-layover-count-as-visiting-a-country",
        "best-digital-scratch-off-map-apps",
    ),
    is_flagship=False,
)

SOUTH_AMERICA_TOOL = MapToolSpec(
    slug="south-america-countries-visited-map",
    name="South America Countries Visited Map",
    short_name="South America",
    seo_title="Free South America Countries Visited Map",
    meta_description=(
        "Mark the South American countries you've visited on a free interactive"
        " map. Count the 12 independent countries or 14 with French Guiana and the"
        " Falklands."
    ),
    hero_eyebrow="Free interactive South America map",
    hero_subtitle=(
        "Click every country you have visited, from Colombia to Patagonia. Count"
        " the 12 independent countries or all 14 destinations, including French"
        " Guiana and the Falkland Islands."
    ),
    dataset_kind="world",
    view_box="216 203 224 224",
    dot_radius=1.5,
    destinations=_SOUTH_AMERICA,
    modes=_region_modes(_SOUTH_AMERICA),
    default_mode_id="all",
    storage_key=COUNTRY_STORAGE_KEY,
    updated=TOOLS_UPDATED,
    cta_headline="Keep the whole route, not just the countries",
    cta_body=(
        "Atlasi stamps every country on your route and rebuilds the trip from your"
        " photos, with each hostel, hike and empanada stop saved in order. Free on"
        " iPhone."
    ),
    cta_location="tool_south_america_map_cta",
    intro_paragraphs=(
        "South America is one of the few continents where visiting every country"
        " is a realistic goal for one long trip: twelve independent countries,"
        " most of them linked by long-distance buses. Mark each one as you go,"
        " keep a Want to Go list for the next leg, and watch the percentage climb.",
        "Two destinations on the map are not independent countries. French Guiana"
        " is an overseas region of France, which puts the European Union on the"
        " South American mainland, and the Falkland Islands are a British Overseas"
        " Territory. Count them in the 14 total, or switch to the 12 independent"
        " countries.",
    ),
    counting_note=(
        "The 12 countries are the independent UN member states of South America."
        " The 14 total adds French Guiana and the Falkland Islands. Panama is"
        " mapped with Central America, and Trinidad and Tobago with the Caribbean."
    ),
    faqs=(
        _faq(
            "How many countries are in South America?",
            "South America has 12 independent countries: Argentina, Bolivia,"
            " Brazil, Chile, Colombia, Ecuador, Guyana, Paraguay, Peru, Suriname,"
            " Uruguay and Venezuela. Atlasi also tracks French Guiana and the"
            " Falkland Islands, for 14 destinations in total.",
        ),
        _faq(
            "Is French Guiana a country?",
            "No. French Guiana is an overseas region of France and part of the"
            " European Union, and it uses the euro. Because it feels like a"
            " distinct place and takes a separate trip, Atlasi counts it as its own"
            " destination in the 14 total.",
        ),
        _faq(
            "Are the Galapagos Islands a separate destination?",
            "No. The Galapagos are part of Ecuador, so a trip there counts as"
            " visiting Ecuador. The same goes for Easter Island, which belongs to"
            " Chile.",
        ),
        _faq(
            "Which South American countries are the least visited?",
            "Among the twelve independent countries, Atlasi rates Guyana, Suriname,"
            " Paraguay and Bolivia as the rarest stamps, alongside French Guiana."
            " The Falkland Islands are the rarest destination of all, reached by a"
            " weekly flight from Chile or the RAF air link from the UK.",
        ),
    ),
    related_tool_slugs=(
        "countries-visited-map",
        "central-america-countries-visited-map",
        "caribbean-islands-visited-map",
    ),
    related_blog_slugs=(
        "how-to-rebuild-travel-history-from-iphone-photos",
        "best-apps-to-track-countries-visited",
        "how-many-countries-are-there",
    ),
    is_flagship=False,
)

CENTRAL_AMERICA_TOOL = MapToolSpec(
    slug="central-america-countries-visited-map",
    name="Central America Countries Visited Map",
    short_name="Central America",
    seo_title="Free Central America Countries Visited Map",
    meta_description=(
        "Mark the 7 Central American countries you've visited, from Belize to"
        " Panama, on a free interactive map. See your percentage and download a"
        " PNG to share."
    ),
    hero_eyebrow="Free interactive Central America map",
    hero_subtitle=(
        "Click the Central American countries you have visited, from Guatemala's"
        " highlands to the Panama Canal. Seven countries, one isthmus, and a"
        " counter to track how many you have covered."
    ),
    dataset_kind="world",
    view_box="238 192 42 39",
    dot_radius=0.5,
    destinations=_CENTRAL_AMERICA,
    modes=_region_modes(_CENTRAL_AMERICA),
    default_mode_id="all",
    storage_key=COUNTRY_STORAGE_KEY,
    updated=TOOLS_UPDATED,
    cta_headline="Map your Central America route",
    cta_body=(
        "Atlasi stamps each country as you cross a border and builds the trip from"
        " your photos, with every volcano hike, surf town and hostel saved. Free on"
        " iPhone."
    ),
    cta_location="tool_central_america_map_cta",
    intro_paragraphs=(
        "Central America is compact enough to cross overland in a few weeks, which"
        " makes it one of the easiest regions to complete. The map zooms in on the"
        " isthmus so even El Salvador and Belize are easy to click, and the"
        " counter shows how many of the seven countries you have reached.",
        "Mexico is usually grouped with North America rather than Central America,"
        " so it is not on this map. You can mark it on the world countries map,"
        " which shares the same saved list as this one.",
    ),
    counting_note=(
        "Central America is the seven countries between Mexico and Colombia:"
        " Belize, Guatemala, El Salvador, Honduras, Nicaragua, Costa Rica and"
        " Panama. All seven are UN member states, so this map has a single count."
    ),
    faqs=(
        _faq(
            "How many countries are in Central America?",
            "Seven: Belize, Costa Rica, El Salvador, Guatemala, Honduras, Nicaragua"
            " and Panama. All seven are independent UN member states, which makes"
            " Central America one of the few regions where every common definition"
            " gives the same count.",
        ),
        _faq(
            "Is Mexico part of Central America?",
            "Mexico is part of North America, and Atlasi groups it there. Southern"
            " Mexico shares a lot of culture and history with Guatemala and Belize,"
            " so many overland routes start there. Mark it on the world map, which"
            " shares your saved list.",
        ),
        _faq(
            "Is Panama in Central or South America?",
            "Panama is in Central America. It meets Colombia at the Darien Gap,"
            " roughly where the two continents join, and it counts toward the seven"
            " Central American countries here.",
        ),
        _faq(
            "How long does it take to visit every Central American country?",
            "Many backpackers cover all seven in four to eight weeks overland"
            " between Guatemala and Panama, using shuttles, local buses and the"
            " occasional short flight. Belize is often added as a detour from"
            " Guatemala or Mexico.",
        ),
    ),
    related_tool_slugs=(
        "countries-visited-map",
        "south-america-countries-visited-map",
        "caribbean-islands-visited-map",
    ),
    related_blog_slugs=(
        "how-to-track-countries-youve-visited",
        "best-travel-tracking-apps-2026",
        "best-apps-for-travel-lists",
    ),
    is_flagship=False,
)

OCEANIA_TOOL = MapToolSpec(
    slug="oceania-countries-visited-map",
    name="Oceania Countries Visited Map",
    short_name="Oceania",
    seo_title="Oceania Countries Visited Map: Free Interactive Map",
    meta_description=(
        "Mark Australia, New Zealand and the Pacific islands you've visited on a"
        " free map. Count the 14 UN countries or all 18 destinations, including"
        " Guam."
    ),
    hero_eyebrow="Free interactive Oceania map",
    hero_subtitle=(
        "Click the countries you have visited across Australia, New Zealand and"
        " the Pacific. Count the 14 UN countries or all 18 destinations, including"
        " Guam, American Samoa, the Cook Islands and French Polynesia."
    ),
    dataset_kind="pacific",
    view_box="350 199 272 205",
    dot_radius=1.9,
    destinations=_OCEANIA,
    modes=_region_modes(_OCEANIA),
    default_mode_id="all",
    storage_key=COUNTRY_STORAGE_KEY,
    updated=TOOLS_UPDATED,
    cta_headline="Keep every island in one passport",
    cta_body=(
        "Atlasi stamps each Pacific nation you reach and turns your photos into"
        " trips, with every dive site, beach and guesthouse pinned on a map. Free"
        " on iPhone."
    ),
    cta_location="tool_oceania_map_cta",
    intro_paragraphs=(
        "Oceania holds some of the least visited countries on Earth. Nauru,"
        " Tuvalu, Kiribati, the Marshall Islands, Micronesia and Palau are among"
        " Atlasi's rarest stamps, partly because flights to some of them run only"
        " a few times a week. The map is centered on the Pacific so every island"
        " nation sits in one view, with clickable dots for islands too small to"
        " draw.",
        "Your selections are shared with the world map, so Australia or Fiji"
        " marked here appears there too. Hawaii, part of the United States, and"
        " New Caledonia, a French territory Atlasi does not track separately, are"
        " shown in a muted color.",
    ),
    counting_note=(
        "The 14 UN countries are Australia, New Zealand and 12 Pacific island"
        " nations. The 18 total adds Guam, American Samoa, the Cook Islands and"
        " French Polynesia. Antarctica has its own stamp on the world map."
    ),
    faqs=(
        _faq(
            "How many countries are in Oceania?",
            "Oceania has 14 independent UN member states: Australia, New Zealand,"
            " Papua New Guinea, Fiji, the Solomon Islands, Vanuatu, Samoa, Tonga,"
            " Kiribati, Tuvalu, Nauru, Palau, the Marshall Islands and Micronesia."
            " Atlasi adds Guam, American Samoa, the Cook Islands and French"
            " Polynesia for 18 destinations.",
        ),
        _faq(
            "What is the least visited country in Oceania?",
            "Tuvalu and Nauru are regularly cited among the least visited countries"
            " in the world, with tourist arrivals in the low thousands per year."
            " Atlasi gives both its highest rarity score, along with Kiribati, the"
            " Marshall Islands, Micronesia and Palau.",
        ),
        _faq(
            "Are the Cook Islands a country?",
            "The Cook Islands govern themselves in free association with New"
            " Zealand. They are not a UN member, but they run their own immigration"
            " and tourism, so Atlasi counts them as a destination in the 18 total."
            " Most visitors fly into Rarotonga from Auckland.",
        ),
        _faq(
            "Why does this map look different from the world map?",
            "Oceania straddles the 180th meridian, where most world maps are cut in"
            " two, which would split Samoa, Tonga and French Polynesia away from"
            " Australia. This map is centered on the Pacific instead, so the whole"
            " region fits in one view. Your selections are the same list either"
            " way.",
        ),
    ),
    related_tool_slugs=(
        "countries-visited-map",
        "asia-countries-visited-map",
        "caribbean-islands-visited-map",
    ),
    related_blog_slugs=(
        "best-apps-that-track-countries-from-photos",
        "how-many-countries-are-there",
        "atlasi-vs-been",
    ),
    is_flagship=False,
)

MAP_TOOLS: tuple[MapToolSpec, ...] = (
    COUNTRIES_TOOL,
    US_STATES_TOOL,
    EUROPE_TOOL,
    ASIA_TOOL,
    AFRICA_TOOL,
    CARIBBEAN_TOOL,
    SOUTH_AMERICA_TOOL,
    CENTRAL_AMERICA_TOOL,
    OCEANIA_TOOL,
)

MAP_TOOLS_BY_SLUG: dict[str, MapToolSpec] = {tool.slug: tool for tool in MAP_TOOLS}
