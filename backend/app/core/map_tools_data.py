"""Domain models and destination tables for /tools visited-map pages.

The country table mirrors ``supabase/seed/countries.sql`` and the rarity scores
mirror ``mobile/src/constants/countryRarity.ts``; ``tests/test_map_tools.py``
fails if either drifts.
"""

from dataclasses import dataclass
from datetime import date
from typing import Literal

DatasetKind = Literal["world", "pacific", "us-states"]

TOOLS_PATH = "/tools"
TOOLS_UPDATED = date(2026, 12, 4)

# Every country map shares one saved list, so France marked on the Europe map
# is already marked on the world map.
COUNTRY_STORAGE_KEY = "atlasi_visited_countries_v1"
US_STATES_STORAGE_KEY = "atlasi_visited_us_states_v1"

UN_RECOGNITIONS = frozenset({"un_member", "observer"})
US_CENSUS_REGIONS: tuple[str, ...] = ("Northeast", "Midwest", "South", "West")

# (minimum country count, "Top N%") bands, highest first. Mirrors
# estimateTravelerPercentile in mobile/src/constants/countryRarity.ts and is
# shipped to visited-map.js so the browser and the app agree.
TRAVELER_PERCENTILE_BANDS: tuple[tuple[int, int], ...] = (
    (121, 1),
    (81, 2),
    (51, 5),
    (31, 10),
    (16, 20),
    (8, 40),
    (4, 60),
    (0, 80),
)


def estimate_traveler_percentile(country_count: int) -> int:
    """Estimated "Top N%" for a traveler with ``country_count`` countries."""
    for minimum, percentile in TRAVELER_PERCENTILE_BANDS:
        if country_count >= minimum:
            return percentile
    return TRAVELER_PERCENTILE_BANDS[-1][1]


# ---------------------------------------------------------------------------
# Domain types
# ---------------------------------------------------------------------------


@dataclass(frozen=True, slots=True)
class DestinationItem:
    """One clickable place. ``group`` is the checklist heading it sits under."""

    code: str
    name: str
    group: str
    region: str
    recognition: str
    rarity: int


@dataclass(frozen=True, slots=True)
class DenominatorMode:
    """A set of codes the map can count against, e.g. the 195 UN countries."""

    id: str
    label: str
    short_label: str
    description: str
    codes: frozenset[str]


@dataclass(frozen=True, slots=True)
class MapToolSpec:
    slug: str
    name: str
    short_name: str
    seo_title: str
    meta_description: str
    hero_eyebrow: str
    hero_subtitle: str
    dataset_kind: DatasetKind
    view_box: str
    dot_radius: float
    destinations: tuple[DestinationItem, ...]
    modes: tuple[DenominatorMode, ...]
    default_mode_id: str
    storage_key: str
    updated: date
    cta_headline: str
    cta_body: str
    cta_location: str
    intro_paragraphs: tuple[str, ...]
    counting_note: str
    faqs: tuple[dict[str, str], ...]
    related_tool_slugs: tuple[str, ...]
    related_blog_slugs: tuple[str, ...]
    is_flagship: bool

    @property
    def path(self) -> str:
        return f"{TOOLS_PATH}/{self.slug}"

    @property
    def default_mode(self) -> DenominatorMode:
        return next(mode for mode in self.modes if mode.id == self.default_mode_id)

    @property
    def is_us_map(self) -> bool:
        return self.dataset_kind == "us-states"


@dataclass(frozen=True, slots=True)
class DestinationGroup:
    """A checklist section. ``mode_counts`` lines up with ``tool.modes``."""

    name: str
    items: tuple[DestinationItem, ...]
    mode_counts: tuple[int, ...]


@dataclass(frozen=True, slots=True)
class MapShape:
    item: DestinationItem
    d: str | None
    cx: float
    cy: float
    inset: bool


@dataclass(frozen=True, slots=True)
class MapLayers:
    """What the SVG draws, bottom to top: muted context land, polygons, dots."""

    context: tuple[str, ...]
    regions: tuple[MapShape, ...]
    dots: tuple[MapShape, ...]


# ---------------------------------------------------------------------------
# Destination tables
# ---------------------------------------------------------------------------

# code|name|region|subregion|recognition|rarity, in seed order.
_COUNTRY_ROWS = """
DZ|Algeria|Africa|North Africa|un_member|5
EG|Egypt|Africa|North Africa|un_member|7
LY|Libya|Africa|North Africa|un_member|9
MA|Morocco|Africa|North Africa|un_member|6
SD|Sudan|Africa|North Africa|un_member|7
TN|Tunisia|Africa|North Africa|un_member|6
BJ|Benin|Africa|West & Central Africa|un_member|8
BF|Burkina Faso|Africa|West & Central Africa|un_member|8
CV|Cape Verde|Africa|West & Central Africa|un_member|7
CI|Ivory Coast|Africa|West & Central Africa|un_member|7
GM|Gambia|Africa|West & Central Africa|un_member|7
GH|Ghana|Africa|West & Central Africa|un_member|7
GN|Guinea|Africa|West & Central Africa|un_member|8
GW|Guinea-Bissau|Africa|West & Central Africa|un_member|9
LR|Liberia|Africa|West & Central Africa|un_member|8
ML|Mali|Africa|West & Central Africa|un_member|8
MR|Mauritania|Africa|West & Central Africa|un_member|8
NE|Niger|Africa|West & Central Africa|un_member|8
NG|Nigeria|Africa|West & Central Africa|un_member|7
SN|Senegal|Africa|West & Central Africa|un_member|8
SL|Sierra Leone|Africa|West & Central Africa|un_member|8
TG|Togo|Africa|West & Central Africa|un_member|8
CM|Cameroon|Africa|West & Central Africa|un_member|8
CF|Central African Republic|Africa|West & Central Africa|un_member|10
TD|Chad|Africa|West & Central Africa|un_member|10
CG|Republic of Congo|Africa|West & Central Africa|un_member|8
CD|Democratic Republic of Congo|Africa|West & Central Africa|un_member|8
GQ|Equatorial Guinea|Africa|West & Central Africa|un_member|9
GA|Gabon|Africa|West & Central Africa|un_member|8
ST|Sao Tome and Principe|Africa|West & Central Africa|un_member|9
BI|Burundi|Africa|East Africa|un_member|9
KM|Comoros|Africa|East Africa|un_member|9
DJ|Djibouti|Africa|East Africa|un_member|9
ER|Eritrea|Africa|East Africa|un_member|10
ET|Ethiopia|Africa|East Africa|un_member|7
KE|Kenya|Africa|East Africa|un_member|7
MG|Madagascar|Africa|East Africa|un_member|8
MW|Malawi|Africa|East Africa|un_member|8
MU|Mauritius|Africa|East Africa|un_member|6
MZ|Mozambique|Africa|East Africa|un_member|8
RW|Rwanda|Africa|East Africa|un_member|8
SC|Seychelles|Africa|East Africa|un_member|9
SO|Somalia|Africa|East Africa|un_member|10
SS|South Sudan|Africa|East Africa|un_member|10
TZ|Tanzania|Africa|East Africa|un_member|7
UG|Uganda|Africa|East Africa|un_member|8
ZM|Zambia|Africa|East Africa|un_member|8
ZW|Zimbabwe|Africa|East Africa|un_member|7
ZZ|Zanzibar|Africa|East Africa|special_region|9
AO|Angola|Africa|Southern Africa|un_member|8
BW|Botswana|Africa|Southern Africa|un_member|7
LS|Lesotho|Africa|Southern Africa|un_member|7
NA|Namibia|Africa|Southern Africa|un_member|7
ZA|South Africa|Africa|Southern Africa|un_member|6
SZ|Swaziland|Africa|Southern Africa|un_member|7
CA|Canada|Americas|North America|un_member|5
MX|Mexico|Americas|North America|un_member|5
US|United States|Americas|North America|un_member|4
BM|Bermuda|Americas|North America|dependent_territory|6
GL|Greenland|Americas|North America|dependent_territory|8
BZ|Belize|Americas|Central America|un_member|7
CR|Costa Rica|Americas|Central America|un_member|6
SV|El Salvador|Americas|Central America|un_member|7
GT|Guatemala|Americas|Central America|un_member|7
HN|Honduras|Americas|Central America|un_member|8
NI|Nicaragua|Americas|Central America|un_member|8
PA|Panama|Americas|Central America|un_member|6
AG|Antigua and Barbuda|Americas|Caribbean|un_member|7
BS|Bahamas|Americas|Caribbean|un_member|6
BB|Barbados|Americas|Caribbean|un_member|7
CU|Cuba|Americas|Caribbean|un_member|8
DM|Dominica|Americas|Caribbean|un_member|7
DO|Dominican Republic|Americas|Caribbean|un_member|6
GD|Grenada|Americas|Caribbean|un_member|7
HT|Haiti|Americas|Caribbean|un_member|8
JM|Jamaica|Americas|Caribbean|un_member|7
KN|Saint Kitts and Nevis|Americas|Caribbean|un_member|7
LC|Saint Lucia|Americas|Caribbean|un_member|7
VC|Saint Vincent and the Grenadines|Americas|Caribbean|un_member|7
TT|Trinidad and Tobago|Americas|Caribbean|un_member|7
AI|Anguilla|Americas|Caribbean|dependent_territory|6
AW|Aruba|Americas|Caribbean|dependent_territory|6
CW|Curacao|Americas|Caribbean|dependent_territory|6
VG|BVI|Americas|Caribbean|dependent_territory|6
KY|Cayman Islands|Americas|Caribbean|dependent_territory|6
GP|Guadeloupe|Americas|Caribbean|dependent_territory|5
MQ|Martinique|Americas|Caribbean|dependent_territory|5
PR|Puerto Rico|Americas|Caribbean|dependent_territory|6
BL|St. Barts|Americas|Caribbean|dependent_territory|5
MF|Saint Martin|Americas|Caribbean|dependent_territory|6
TC|Turks and Caicos|Americas|Caribbean|dependent_territory|6
VI|USVI|Americas|Caribbean|dependent_territory|6
AR|Argentina|Americas|South America|un_member|6
BO|Bolivia|Americas|South America|un_member|8
BR|Brazil|Americas|South America|un_member|6
CL|Chile|Americas|South America|un_member|6
CO|Colombia|Americas|South America|un_member|7
EC|Ecuador|Americas|South America|un_member|7
GY|Guyana|Americas|South America|un_member|8
PY|Paraguay|Americas|South America|un_member|8
PE|Peru|Americas|South America|un_member|6
SR|Suriname|Americas|South America|un_member|8
UY|Uruguay|Americas|South America|un_member|7
VE|Venezuela|Americas|South America|un_member|7
FK|Falkland Islands|Americas|South America|dependent_territory|10
GF|French Guiana|Americas|South America|dependent_territory|8
BH|Bahrain|Asia|Middle East|un_member|8
CY|Cyprus|Asia|Middle East|un_member|6
IR|Iran|Asia|Middle East|un_member|8
IQ|Iraq|Asia|Middle East|un_member|8
IL|Israel|Asia|Middle East|un_member|6
JO|Jordan|Asia|Middle East|un_member|7
KW|Kuwait|Asia|Middle East|un_member|8
LB|Lebanon|Asia|Middle East|un_member|7
OM|Oman|Asia|Middle East|un_member|8
QA|Qatar|Asia|Middle East|un_member|7
SA|Saudi Arabia|Asia|Middle East|un_member|7
SY|Syria|Asia|Middle East|un_member|9
TR|Turkey|Asia|Middle East|un_member|6
AE|United Arab Emirates|Asia|Middle East|un_member|7
YE|Yemen|Asia|Middle East|un_member|9
PS|Palestine|Asia|Middle East|observer|7
XN|Northern Cyprus|Asia|Middle East|disputed|9
AF|Afghanistan|Asia|Central Asia|un_member|9
KZ|Kazakhstan|Asia|Central Asia|un_member|7
KG|Kyrgyzstan|Asia|Central Asia|un_member|9
MN|Mongolia|Asia|Central Asia|un_member|9
TJ|Tajikistan|Asia|Central Asia|un_member|9
TM|Turkmenistan|Asia|Central Asia|un_member|10
UZ|Uzbekistan|Asia|Central Asia|un_member|9
AM|Armenia|Asia|Central Asia|un_member|8
AZ|Azerbaijan|Asia|Central Asia|un_member|8
GE|Georgia|Asia|Central Asia|un_member|8
BD|Bangladesh|Asia|South Asia|un_member|8
BT|Bhutan|Asia|South Asia|un_member|9
IN|India|Asia|South Asia|un_member|7
MV|Maldives|Asia|South Asia|un_member|9
NP|Nepal|Asia|South Asia|un_member|8
PK|Pakistan|Asia|South Asia|un_member|8
LK|Sri Lanka|Asia|South Asia|un_member|7
BN|Brunei|Asia|East & Southeast Asia|un_member|9
KH|Cambodia|Asia|East & Southeast Asia|un_member|7
ID|Indonesia|Asia|East & Southeast Asia|un_member|7
LA|Laos|Asia|East & Southeast Asia|un_member|9
MY|Malaysia|Asia|East & Southeast Asia|un_member|7
MM|Myanmar|Asia|East & Southeast Asia|un_member|8
PH|Philippines|Asia|East & Southeast Asia|un_member|7
SG|Singapore|Asia|East & Southeast Asia|un_member|6
TH|Thailand|Asia|East & Southeast Asia|un_member|6
TL|East Timor|Asia|East & Southeast Asia|un_member|9
VN|Vietnam|Asia|East & Southeast Asia|un_member|7
CN|China|Asia|East & Southeast Asia|un_member|5
JP|Japan|Asia|East & Southeast Asia|un_member|5
KP|North Korea|Asia|East & Southeast Asia|un_member|10
KR|South Korea|Asia|East & Southeast Asia|un_member|6
TW|Taiwan|Asia|East & Southeast Asia|disputed|6
HK|Hong Kong|Asia|East & Southeast Asia|special_region|6
MO|Macau|Asia|East & Southeast Asia|special_region|6
AT|Austria|Europe|Core Europe|un_member|5
BE|Belgium|Europe|Core Europe|un_member|5
FR|France|Europe|Core Europe|un_member|4
DE|Germany|Europe|Core Europe|un_member|4
LI|Liechtenstein|Europe|Core Europe|un_member|3
LU|Luxembourg|Europe|Core Europe|un_member|5
MC|Monaco|Europe|Core Europe|un_member|5
NL|Netherlands|Europe|Core Europe|un_member|5
CH|Switzerland|Europe|Core Europe|un_member|5
DK|Denmark|Europe|Nordics|un_member|6
FI|Finland|Europe|Nordics|un_member|6
IS|Iceland|Europe|Nordics|un_member|8
NO|Norway|Europe|Nordics|un_member|6
SE|Sweden|Europe|Nordics|un_member|6
FO|Faroe Islands|Europe|Nordics|dependent_territory|8
GB|United Kingdom|Europe|British Isles|un_member|5
IE|Ireland|Europe|British Isles|un_member|5
IM|Isle of Man|Europe|British Isles|dependent_territory|5
XI|Northern Ireland|Europe|British Isles|constituent_country|7
XS|Scotland|Europe|British Isles|constituent_country|7
XW|Wales|Europe|British Isles|constituent_country|7
BY|Belarus|Europe|Eastern Europe|un_member|8
BG|Bulgaria|Europe|Eastern Europe|un_member|7
CZ|Czech Republic|Europe|Eastern Europe|un_member|6
EE|Estonia|Europe|Eastern Europe|un_member|7
HU|Hungary|Europe|Eastern Europe|un_member|6
LV|Latvia|Europe|Eastern Europe|un_member|7
LT|Lithuania|Europe|Eastern Europe|un_member|7
MD|Moldova|Europe|Eastern Europe|un_member|8
PL|Poland|Europe|Eastern Europe|un_member|6
RO|Romania|Europe|Eastern Europe|un_member|7
RU|Russia|Europe|Eastern Europe|un_member|7
SK|Slovakia|Europe|Eastern Europe|un_member|7
UA|Ukraine|Europe|Eastern Europe|un_member|8
AL|Albania|Europe|Balkans|un_member|8
BA|Bosnia and Herzegovina|Europe|Balkans|un_member|8
HR|Croatia|Europe|Balkans|un_member|6
ME|Montenegro|Europe|Balkans|un_member|8
MK|North Macedonia|Europe|Balkans|un_member|8
RS|Serbia|Europe|Balkans|un_member|7
SI|Slovenia|Europe|Balkans|un_member|7
XK|Kosovo|Europe|Balkans|disputed|9
AD|Andorra|Europe|Southern Europe|un_member|5
GR|Greece|Europe|Southern Europe|un_member|6
IT|Italy|Europe|Southern Europe|un_member|4
MT|Malta|Europe|Southern Europe|un_member|6
PT|Portugal|Europe|Southern Europe|un_member|5
SM|San Marino|Europe|Southern Europe|un_member|5
ES|Spain|Europe|Southern Europe|un_member|4
VA|Vatican City|Europe|Southern Europe|observer|3
GI|Gibraltar|Europe|Southern Europe|dependent_territory|5
AU|Australia|Oceania|Australia & New Zealand|un_member|7
NZ|New Zealand|Oceania|Australia & New Zealand|un_member|7
FJ|Fiji|Oceania|Pacific Islands|un_member|8
PG|Papua New Guinea|Oceania|Pacific Islands|un_member|9
SB|Solomon Islands|Oceania|Pacific Islands|un_member|9
VU|Vanuatu|Oceania|Pacific Islands|un_member|9
KI|Kiribati|Oceania|Pacific Islands|un_member|10
MH|Marshall Islands|Oceania|Pacific Islands|un_member|10
FM|Micronesia|Oceania|Pacific Islands|un_member|10
NR|Nauru|Oceania|Pacific Islands|un_member|10
PW|Palau|Oceania|Pacific Islands|un_member|10
GU|Guam|Oceania|Pacific Islands|dependent_territory|9
WS|Samoa|Oceania|Pacific Islands|un_member|9
TO|Tonga|Oceania|Pacific Islands|un_member|9
TV|Tuvalu|Oceania|Pacific Islands|un_member|10
AS|American Samoa|Oceania|Pacific Islands|dependent_territory|9
CK|Cook Islands|Oceania|Pacific Islands|dependent_territory|9
PF|French Polynesia|Oceania|Pacific Islands|dependent_territory|8
AQ|Antarctica|Antarctica|Antarctica|territory|10
"""

# code|name|group|recognition. Groups are the US Census Bureau regions.
_US_ROWS = """
CT|Connecticut|Northeast|state
ME|Maine|Northeast|state
MA|Massachusetts|Northeast|state
NH|New Hampshire|Northeast|state
NJ|New Jersey|Northeast|state
NY|New York|Northeast|state
PA|Pennsylvania|Northeast|state
RI|Rhode Island|Northeast|state
VT|Vermont|Northeast|state
IL|Illinois|Midwest|state
IN|Indiana|Midwest|state
IA|Iowa|Midwest|state
KS|Kansas|Midwest|state
MI|Michigan|Midwest|state
MN|Minnesota|Midwest|state
MO|Missouri|Midwest|state
NE|Nebraska|Midwest|state
ND|North Dakota|Midwest|state
OH|Ohio|Midwest|state
SD|South Dakota|Midwest|state
WI|Wisconsin|Midwest|state
AL|Alabama|South|state
AR|Arkansas|South|state
DE|Delaware|South|state
FL|Florida|South|state
GA|Georgia|South|state
KY|Kentucky|South|state
LA|Louisiana|South|state
MD|Maryland|South|state
MS|Mississippi|South|state
NC|North Carolina|South|state
OK|Oklahoma|South|state
SC|South Carolina|South|state
TN|Tennessee|South|state
TX|Texas|South|state
VA|Virginia|South|state
WV|West Virginia|South|state
AK|Alaska|West|state
AZ|Arizona|West|state
CA|California|West|state
CO|Colorado|West|state
HI|Hawaii|West|state
ID|Idaho|West|state
MT|Montana|West|state
NV|Nevada|West|state
NM|New Mexico|West|state
OR|Oregon|West|state
UT|Utah|West|state
WA|Washington|West|state
WY|Wyoming|West|state
DC|Washington, DC|Federal District|federal_district
PR|Puerto Rico|US Territories|territory
VI|U.S. Virgin Islands|US Territories|territory
GU|Guam|US Territories|territory
AS|American Samoa|US Territories|territory
MP|Northern Mariana Islands|US Territories|territory
"""


def _rows(table: str) -> list[list[str]]:
    return [line.split("|") for line in table.strip().splitlines()]


@dataclass(frozen=True, slots=True)
class _Country:
    item: DestinationItem
    subregion: str


_COUNTRIES: tuple[_Country, ...] = tuple(
    _Country(
        item=DestinationItem(
            code=code,
            name=name,
            group=subregion,
            region=region,
            recognition=recognition,
            rarity=int(rarity),
        ),
        subregion=subregion,
    )
    for code, name, region, subregion, recognition, rarity in _rows(_COUNTRY_ROWS)
)

COUNTRIES_228: tuple[DestinationItem, ...] = tuple(c.item for c in _COUNTRIES)

US_DESTINATIONS: tuple[DestinationItem, ...] = tuple(
    DestinationItem(
        code=code,
        name=name,
        group=group,
        region="United States",
        recognition=recognition,
        rarity=5,
    )
    for code, name, group, recognition in _rows(_US_ROWS)
)


def _countries_where(
    *, region: str | None = None, subregion: str | None = None
) -> tuple[DestinationItem, ...]:
    return tuple(
        c.item
        for c in _COUNTRIES
        if (region is None or c.item.region == region)
        and (subregion is None or c.subregion == subregion)
    )


def _codes(items: tuple[DestinationItem, ...]) -> frozenset[str]:
    return frozenset(item.code for item in items)


def _un_only(items: tuple[DestinationItem, ...]) -> tuple[DestinationItem, ...]:
    return tuple(item for item in items if item.recognition in UN_RECOGNITIONS)


def _region_modes(items: tuple[DestinationItem, ...]) -> tuple[DenominatorMode, ...]:
    """The full region plus, when it differs, its UN member and observer subset."""
    un_items = _un_only(items)
    if len(un_items) == len(items):
        return (
            DenominatorMode(
                id="all",
                label=f"{len(items)} Countries",
                short_label=f"{len(items)}",
                description="Every country in the region is a UN member state.",
                codes=_codes(items),
            ),
        )
    return (
        DenominatorMode(
            id="all",
            label=f"All {len(items)} Destinations",
            short_label=f"All {len(items)}",
            description=(
                "Every destination Atlasi tracks here, including territories and"
                " disputed states."
            ),
            codes=_codes(items),
        ),
        DenominatorMode(
            id="un",
            label=f"{len(un_items)} UN Countries",
            short_label=f"{len(un_items)} UN",
            description="UN member states, plus UN observer states where present.",
            codes=_codes(un_items),
        ),
    )


def _faq(question: str, answer: str) -> dict[str, str]:
    return {"question": question, "answer": answer}
