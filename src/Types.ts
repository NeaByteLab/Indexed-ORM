/** Upgrade builder: define stores and indexes. */
export interface Builder {
  /** Define store and key path; returns chain. */
  store(storeName: string, keyPath: string): Chain
}

/** Fluent chain for defining indexes on a store. */
export interface Chain {
  /** Add index by name; returns chain. */
  index(indexName: string): Chain
}

/** Options when creating a store handle. */
export interface CreateStoreOptions {
  /** Transaction durability */
  durability?: TransactionDurability
}

/** Opened database handle; access stores by name. */
export interface DBHandle {
  /** Returns store handle by name. */
  store(name: string): StoreHandle<unknown>
}

/**
 * Query options for find, count, keys, each.
 * @description Filters, order, limit, offset, and index selection.
 * @template T - Item type in the store
 */
export interface FindOptions<T = unknown> {
  /** Index name to query; omit for primary key */
  index?: string
  /** Sort direction */
  order?: 'asc' | 'desc'
  /** Exact key match */
  eq?: IDBValidKey
  /** Exclude this key */
  notEq?: IDBValidKey
  /** Lower bound for range */
  min?: IDBValidKey
  /** Upper bound for range */
  max?: IDBValidKey
  /** Include min bound in range */
  includeMin?: boolean
  /** Include max bound in range */
  includeMax?: boolean
  /** Prefix match (string keys) */
  prefix?: string
  /** Multiple prefix match */
  prefixes?: string[]
  /** Case-insensitive comparison */
  ignoreCase?: boolean
  /** Keys allowed; others filtered out */
  anyOf?: IDBValidKey[]
  /** Keys excluded */
  noneOf?: IDBValidKey[]
  /** Custom filter predicate */
  where?: (item: T) => boolean
  /** Deduplicate by index/key value */
  distinct?: boolean
  /** Pre-built key ranges */
  ranges?: IDBKeyRange[]
  /** Max items returned */
  limit?: number
  /** Skip first N items */
  offset?: number
}

/** First cursor entry value and key. */
export type FirstCursorValue = { value: unknown; key: IDBValidKey }

/** Global with IDBKeyRange constructor (browser). */
export type GlobalWithIDBKeyRange = typeof globalThis & { IDBKeyRange: typeof IDBKeyRange }

/** Global with indexedDB factory (browser). */
export type GlobalWithIndexedDB = typeof globalThis & { indexedDB: IDBFactory }

/** IDBObjectStore.add optional key parameter type. */
export type IDBStoreAddKeyParam = Parameters<IDBObjectStore['add']>[1]

/** IDBObjectStore.get key parameter type. */
export type IDBStoreKeyParam = Parameters<IDBObjectStore['get']>[0]

/** IndexedDB key type: string, number, Date, or buffer. */
export type IDBValidKey = string | number | Date | ArrayBufferView | ArrayBuffer

/** Options used to build IDBKeyRange (eq, min, max, prefix). */
export type KeyRangeOptions = Pick<
  FindOptions,
  'eq' | 'min' | 'max' | 'includeMin' | 'includeMax' | 'prefix'
>

/** Options when opening the database. */
export interface OpenOptions {
  /** Transaction durability */
  durability?: TransactionDurability
}

/**
 * Store handle: CRUD, find, count, each, modify.
 * @description Async API for one object store.
 * @template T - Item type
 */
export interface StoreHandle<T = unknown> {
  /** Add item; optional key for keyPath store. */
  add(item: T, key?: IDBValidKey): Promise<IDBValidKey>
  /** Clear all items in store. */
  clear(): Promise<void>
  /** Count items matching options. */
  count(options?: FindOptions<T>): Promise<number>
  /** Delete item by key. */
  delete(key: IDBValidKey): Promise<void>
  /** Delete multiple keys in one transaction. */
  deleteMany(keys: IDBValidKey[]): Promise<void>
  /** Iterate items; return false to stop. */
  each(callback: (item: T) => void | false, options?: FindOptions<T>): Promise<void>
  /** Iterate keys only; return false to stop. */
  eachKey(callback: (key: IDBValidKey) => void | false, options?: FindOptions<T>): Promise<void>
  /** Iterate unique keys of index; return false to stop. */
  eachUniqueKey(
    indexName: string,
    callback: (key: IDBValidKey) => void | false,
    options?: FindOptions<T>
  ): Promise<void>
  /** Find items matching options. */
  find(options?: FindOptions<T>): Promise<T[]>
  /** First item matching options. */
  first(options?: FindOptions<T>): Promise<T | undefined>
  /** Get one item by key. */
  get(key: IDBValidKey): Promise<T | undefined>
  /** Primary keys matching options. */
  keys(options?: FindOptions<T>): Promise<IDBValidKey[]>
  /** Last item matching options. */
  last(options?: FindOptions<T>): Promise<T | undefined>
  /** Update items in place; returns number updated. */
  modify(
    changeCallback: (item: T) => void | Partial<T> | false,
    options?: FindOptions<T>
  ): Promise<number>
  /** Alias for keys. */
  primaryKeys(options?: FindOptions<T>): Promise<IDBValidKey[]>
  /** Put item; returns key. */
  put(item: T): Promise<IDBValidKey>
  /** Put multiple items in one transaction. */
  putMany(items: T[]): Promise<void>
  /** Unique keys from index. */
  uniqueKeys(index?: string, options?: FindOptions<T>): Promise<IDBValidKey[]>
  /** Merge changes into item at key. */
  update(key: IDBValidKey, changes: Partial<T>): Promise<void>
}

/** Store key path and index names from schema. */
export interface StoreSchemaConfig {
  /** Primary key path */
  keyPath: string
  /** Index names */
  indexes: string[]
}

/** Transaction durability: default or relaxed. */
export type TransactionDurability = 'default' | 'relaxed'
