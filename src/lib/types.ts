export interface Term {
  id?: string
  localId?: string
  label?: string
  labels?: Record<string, string>
}

/** Compact record built from the `dc` profile — what the results grid renders. */
export interface ObjectRecord {
  id: string
  uri?: string
  objectNumber?: string
  title?: string
  description?: string
  date?: string
  creators?: Term[]
  types?: Term[]
  materials?: Term[]
  subjects?: Term[]
  places?: Term[]
  publishers?: Term[]
  sets?: string[]
  rights?: string
  iiifIds?: string[]
  iiifId?: string
  imageUrl?: string
  error?: string
  unsupported?: boolean
  profiles?: string[]
}

export interface EdmTerm {
  id?: string
  uri?: string
  label?: string
  labels?: Record<string, string[]>
  notation?: string
  sameAs?: string[]
}

export interface EdmAgent {
  id?: string
  uri?: string
  name?: string
  birthDate?: string
  deathDate?: string
  birthPlace?: string
  deathPlace?: string
  occupations?: string[]
  sameAs?: string[]
}

export interface EdmSummary {
  titles: string[]
  titlesByLang?: Record<string, string[]>
  alternativeTitles: string[]
  descriptions?: Record<string, string[]>
  provenance: string[]
  creditLine?: string
  created?: string
  extent?: string
  edmType?: string
  objectTypes: EdmTerm[]
  medium: EdmTerm[]
  subjects: EdmTerm[]
  sets: EdmTerm[]
  currentLocation?: string
  relatedObjectIds: string[]
  referencedByIds: string[]
  agents: EdmAgent[]
  places: { name?: string; lat?: number; long?: number; sameAs?: string[] }[]
  landingPage?: string
  fullImage?: string
  rights?: string
  dataProvider?: string
}

export interface ObjectDetail extends ObjectRecord {
  edm: EdmSummary | null
}

export interface SearchResult {
  requestUrl: string
  total: number
  ids: string[]
  uris: string[]
  nextToken: string | null
  prevToken: string | null
  nextUrl: string | null
  records?: ObjectRecord[]
}

/** Mirrors the Search API's parameter list. All values are strings. */
export interface Query {
  creator: string[]
  type: string[]
  material: string[]
  technique: string[]
  aboutActor: string[]
  memberOfSetId: string[]
  title: string
  description: string
  creationDate: string
  objectNumber: string
  imageAvailable: '' | 'true' | 'false'
}

export const EMPTY_QUERY: Query = {
  creator: [],
  type: [],
  material: [],
  technique: [],
  aboutActor: [],
  memberOfSetId: [],
  title: '',
  description: '',
  creationDate: '',
  objectNumber: '',
  imageAvailable: 'true',
}

export const MULTI_FIELDS = ['creator', 'type', 'material', 'technique', 'aboutActor', 'memberOfSetId'] as const
export const TEXT_FIELDS = ['title', 'description', 'creationDate', 'objectNumber'] as const

export interface OaiSet {
  id: string
  name: string
}

export interface ChangeEvent {
  type: string
  endTime: string
  canonical?: string
  id?: string
  objectType?: string
  format?: string
  profile?: string
  /** Whether the record is a collection object or a library/bibliographic one. */
  kind?: 'collection' | 'library' | 'other'
}

export interface ConceptDetail {
  id: string
  uri?: string
  label?: string
  labels?: Record<string, string>
  altLabels?: unknown
  scopeNote?: unknown
  broader: { id?: string; uri?: string; label?: string }[]
  narrower: { id?: string; uri?: string; label?: string }[]
  related: { id?: string; uri?: string; label?: string }[]
  exactMatch: string[]
  raw?: unknown
}

export interface ActorDetail {
  id: string
  uri?: string
  type?: string
  names: string[]
  born?: string
  died?: string
  notes: string[]
  equivalent: string[]
  raw?: unknown
}
