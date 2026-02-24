import type * as Types from '@app/Types.ts'
import Request from '@app/Request.ts'
import Range from '@app/Range.ts'

/**
 * True if value passes find options filters.
 * @description Checks anyOf, noneOf, where, distinct, ignoreCase.
 * @param value - Record or value to test
 * @param key - Key for this record (or undefined)
 * @param options - Find options to apply
 * @param keyPath - Primary key path on record
 * @param indexName - Index name when querying index
 * @param distinctSeenKeys - Set for distinct deduplication
 * @returns True when value passes all filters
 */
function applyFindFilters<T>(
  value: unknown,
  key: Types.IDBValidKey | undefined,
  options: Types.FindOptions<T> | undefined,
  keyPath: string,
  indexName: string | undefined,
  distinctSeenKeys: Set<Types.IDBValidKey>
): boolean {
  if (!options) {
    return true
  }
  const itemRecord = value as Record<string, Types.IDBValidKey | unknown>
  const itemKey = (itemRecord[keyPath] as Types.IDBValidKey | undefined) ?? key
  if (options.anyOf?.length) {
    const allowedKeySet = new Set(options.anyOf)
    if (itemKey === undefined || !allowedKeySet.has(itemKey)) {
      return false
    }
  }
  if (options.noneOf?.length) {
    const excludedKeySet = new Set(options.noneOf)
    if (itemKey !== undefined && excludedKeySet.has(itemKey)) {
      return false
    }
  }
  if (options.notEq !== undefined && itemKey === options.notEq) {
    return false
  }
  if (options.where && !options.where(value as T)) {
    return false
  }
  if (options.distinct) {
    const keyField = indexName ?? keyPath
    const keyValue = itemRecord[keyField] as Types.IDBValidKey | undefined
    if (keyValue !== undefined) {
      if (distinctSeenKeys.has(keyValue)) {
        return false
      }
      distinctSeenKeys.add(keyValue)
    }
  }
  if (options.ignoreCase) {
    const keyField = indexName ?? keyPath
    const fieldValueLower = String(itemRecord[keyField] ?? '').toLowerCase()
    if (options.eq !== undefined && fieldValueLower !== String(options.eq).toLowerCase()) {
      return false
    }
    if (
      options.prefix !== undefined &&
      !fieldValueLower.startsWith(String(options.prefix).toLowerCase())
    ) {
      return false
    }
    if (options.prefixes?.length) {
      const prefixLowers = options.prefixes.map((prefixVal) => String(prefixVal).toLowerCase())
      if (!prefixLowers.some((prefixLower) => fieldValueLower.startsWith(prefixLower))) {
        return false
      }
    }
  }
  return true
}

/**
 * Filter and slice key list by options.
 * @description Applies anyOf, noneOf, notEq, order, offset, limit.
 * @param keyList - Array of keys
 * @param options - Find options
 * @returns Filtered and sliced key array
 */
function applyKeyListOptions<T>(
  keyList: Types.IDBValidKey[],
  options: Types.FindOptions<T> | undefined
): Types.IDBValidKey[] {
  let list = keyList
  if (options?.anyOf?.length) {
    const allowedKeySet = new Set(options.anyOf)
    list = list.filter((keyValue) => allowedKeySet.has(keyValue))
  }
  if (options?.noneOf?.length) {
    const excludedKeySet = new Set(options.noneOf)
    list = list.filter((keyValue) => !excludedKeySet.has(keyValue))
  }
  if (options?.notEq !== undefined) {
    list = list.filter((keyValue) => keyValue !== options.notEq)
  }
  if (options?.order === 'desc') {
    list = list.slice().reverse()
  }
  if (options?.offset !== undefined) {
    list = list.slice(options.offset)
  }
  if (options?.limit !== undefined) {
    list = list.slice(0, options.limit)
  }
  return list
}

/**
 * First cursor item for store and options.
 * @description Opens cursor in direction and returns first.
 * @param tx - Transaction getter
 * @param storeName - Object store name
 * @param options - Find options
 * @param direction - Cursor direction
 * @returns Promise of first item or undefined
 */
async function getFirstCursorEntry<T>(
  tx: (mode?: IDBTransactionMode) => IDBTransaction,
  storeName: string,
  options: Types.FindOptions<T> | undefined,
  direction: IDBCursorDirection
): Promise<T | undefined> {
  const range: IDBKeyRange | null = (options?.ranges?.length ? options.ranges[0] : null) ??
    Range.buildKeyRange(options ?? {}) ??
    null
  const transaction = tx()
  const objectStore = transaction.objectStore(storeName)
  const { target } = getQueryContext(objectStore, options)
  const entry = await Request.getFirstCursorValue(target, range, direction)
  return entry ? (entry.value as T) : undefined
}

/**
 * Target, direction, ranges from find options.
 * @description Resolves store or index and key ranges.
 * @param objectStore - IDB object store
 * @param options - Find options
 * @returns Target, direction, and ranges array
 */
function getQueryContext<T>(
  objectStore: IDBObjectStore,
  options: Types.FindOptions<T> | undefined
): {
  target: IDBObjectStore | IDBIndex
  direction: IDBCursorDirection
  ranges: (IDBKeyRange | null)[]
} {
  const indexName = options?.index
  const target = indexName ? objectStore.index(indexName) : objectStore
  const direction = options?.order === 'desc' ? 'prev' : 'next'
  const ranges = options?.ranges?.length
    ? options.ranges
    : [Range.buildKeyRange(options ?? {}) ?? null]
  return { target, direction, ranges }
}

/**
 * True if options use only key range.
 * @description No where, anyOf, noneOf, distinct, or ignoreCase.
 * @param options - Find options to check
 * @returns True when only range/limit/offset matter
 */
function isSimpleFindOptions<T>(options: Types.FindOptions<T> | undefined): boolean {
  if (!options) {
    return true
  }
  return (
    !options.where &&
    !options.anyOf?.length &&
    !options.noneOf?.length &&
    options.notEq === undefined &&
    !options.distinct &&
    !options.ignoreCase
  )
}

/**
 * Iterate cursor with filters and callback.
 * @description Applies offset, limit, filters; calls onItem per record.
 * @param target - Object store or index
 * @param ranges - Key ranges
 * @param direction - Cursor direction
 * @param options - Find options
 * @param keyPath - Primary key path
 * @param indexName - Index name when using index
 * @param onItem - Callback per record; return false to stop
 * @returns Promise when iteration ends
 */
async function runEachCursor<T>(
  target: IDBObjectStore | IDBIndex,
  ranges: (IDBKeyRange | null)[],
  direction: IDBCursorDirection,
  options: Types.FindOptions<T> | undefined,
  keyPath: string,
  indexName: string | undefined,
  onItem: (value: unknown, key: Types.IDBValidKey) => void | false
): Promise<void> {
  const offset = options?.offset ?? 0
  const limit = options?.limit
  const distinctSeenKeys = new Set<Types.IDBValidKey>()
  let cursorIndex = 0
  await runRangesSequentially(target, ranges, direction, (value, key) => {
    if (
      !applyFindFilters(
        value,
        key as Types.IDBValidKey,
        options,
        keyPath,
        indexName,
        distinctSeenKeys
      )
    ) {
      return
    }
    if (cursorIndex < offset) {
      cursorIndex += 1
      return
    }
    if (limit !== undefined && cursorIndex - offset >= limit) {
      return false
    }
    cursorIndex += 1
    return onItem(value, key as Types.IDBValidKey)
  })
}

/**
 * Run callback over each range in order.
 * @description Stops when callback returns false.
 * @param target - Object store or index
 * @param ranges - Key ranges to iterate
 * @param direction - Cursor direction
 * @param callback - Invoked per record; return false to stop
 * @returns Promise when iteration ends
 */
async function runRangesSequentially(
  target: IDBObjectStore | IDBIndex,
  ranges: (IDBKeyRange | null)[],
  direction: IDBCursorDirection,
  callback: (value: unknown, key: Types.IDBValidKey) => void | false
): Promise<void> {
  /**
   * Process one range; recurse or stop.
   * @description Stops when callback returns false.
   * @param rangeIndex - Index into ranges array
   * @returns Promise when range done or stopped
   */
  async function runNextRange(rangeIndex: number): Promise<void> {
    if (rangeIndex >= ranges.length) {
      return
    }
    const completed = await Request.iterateValueCursorReadOnly(
      target,
      ranges[rangeIndex] ?? null,
      direction,
      callback
    )
    if (!completed) {
      return
    }
    return runNextRange(rangeIndex + 1)
  }
  return await runNextRange(0)
}

/**
 * Transaction with optional relaxed durability.
 * @description Uses relaxed when requested and supported.
 * @param db - IDB database
 * @param storeNames - Store names in transaction
 * @param mode - Transaction mode
 * @param durability - Optional relaxed durability
 * @returns IDB transaction
 */
function transactionWithDurability(
  db: IDBDatabase,
  storeNames: string[],
  mode: IDBTransactionMode,
  durability?: Types.TransactionDurability
): IDBTransaction {
  if (durability === 'relaxed') {
    try {
      const dbWithOpts = db as IDBDatabase & {
        transaction(s: string[], m: IDBTransactionMode, o?: { durability: string }): IDBTransaction
      }
      return dbWithOpts.transaction(storeNames, mode, { durability: 'relaxed' })
    } catch {
      return db.transaction(storeNames, mode)
    }
  }
  return db.transaction(storeNames, mode)
}

/**
 * Factory for store handle with CRUD and query API.
 * @description Creates StoreHandle bound to one object store.
 */
export default class Store {
  /**
   * Create store handle for one object store.
   * @description Returns async handle with get, put, find, each, etc.
   * @param db - Opened IDB database
   * @param storeName - Object store name
   * @param keyPath - Primary key path
   * @param options - Optional durability for transactions
   * @returns Store handle for this store
   */
  static createStore<T = unknown>(
    db: IDBDatabase,
    storeName: string,
    keyPath: string,
    options?: Types.CreateStoreOptions
  ): Types.StoreHandle<T> {
    const durability = options?.durability
    /**
     * Get transaction for store with mode.
     * @description Uses durability when relaxed requested.
     * @param mode - Readonly or readwrite
     * @param storeNames - Store names; defaults to this store
     * @returns IDB transaction
     */
    function tx(
      mode: IDBTransactionMode = 'readonly',
      storeNames: string[] = [storeName]
    ): IDBTransaction {
      return transactionWithDurability(db, storeNames, mode, durability)
    }
    /**
     * Commit transaction when supported.
     * @description Calls commit() if present on transaction.
     * @param transaction - IDB transaction to commit
     * @returns Nothing
     */
    function commitIfSupported(transaction: IDBTransaction): void {
      const commit = (transaction as IDBTransaction & { commit?: () => void }).commit
      if (typeof commit === 'function') {
        commit.call(transaction)
      }
    }
    /** Self-reference to store handle for recursion. */
    const self = (): Types.StoreHandle<T> =>
      Store.createStore(db, storeName, keyPath, options) as Types.StoreHandle<T>
    return {
      /**
       * Add item with optional key.
       * @description Fails if key exists when keyPath store.
       * @param item - Item to add
       * @param key - Optional key when store has keyPath
       * @returns Promise of key
       */
      async add(item: T, key?: Types.IDBValidKey): Promise<Types.IDBValidKey> {
        const transaction = tx('readwrite')
        const objectStore = transaction.objectStore(storeName)
        const idbRequest = key !== undefined
          ? objectStore.add(item as T, key as Types.IDBStoreAddKeyParam)
          : objectStore.add(item as T)
        commitIfSupported(transaction)
        return (await Request.toPromise(idbRequest)) as Types.IDBValidKey
      },
      /**
       * Clear all items in store.
       * @description Single readwrite transaction.
       * @returns Promise when done
       */
      async clear(): Promise<void> {
        const transaction = tx('readwrite')
        transaction.objectStore(storeName).clear()
        commitIfSupported(transaction)
        await Request.toPromiseTx(transaction)
      },
      /**
       * Count items matching options.
       * @description Uses range count or find then length.
       * @param options - Find options
       * @returns Promise of count
       */
      async count(options?: Types.FindOptions<T>): Promise<number> {
        if (!isSimpleFindOptions(options)) {
          const items = await self().find(options)
          return items.length
        }
        const transaction = tx()
        const objectStore = transaction.objectStore(storeName)
        const { target, ranges } = getQueryContext(objectStore, options)
        const rangeCounts = await Promise.all(
          ranges.map((keyRange) =>
            Request.toPromise(target.count(keyRange === null ? undefined : keyRange))
          )
        )
        return rangeCounts.reduce((totalSum, rangeCount) => totalSum + rangeCount, 0)
      },
      /**
       * Delete item by key.
       * @description No-op when key null or undefined.
       * @param key - Primary key to delete
       * @returns Promise when done
       */
      async delete(key: Types.IDBValidKey): Promise<void> {
        if (key === undefined || key === null) {
          return
        }
        const transaction = tx('readwrite')
        transaction.objectStore(storeName).delete(key as Types.IDBStoreKeyParam)
        commitIfSupported(transaction)
        await Request.toPromiseTx(transaction)
      },
      /**
       * Delete multiple keys in one transaction.
       * @description No-op when keys not an array.
       * @param keys - Array of keys to delete
       * @returns Promise when done
       */
      async deleteMany(keys: Types.IDBValidKey[]): Promise<void> {
        if (!Array.isArray(keys)) {
          return
        }
        const transaction = tx('readwrite')
        const objectStore = transaction.objectStore(storeName)
        for (const primaryKey of keys) {
          objectStore.delete(primaryKey as Types.IDBStoreKeyParam)
        }
        commitIfSupported(transaction)
        await Request.toPromiseTx(transaction)
      },
      /**
       * Iterate items; return false to stop.
       * @description Runs callback per item with options applied.
       * @param callback - Invoked with item; return false to stop
       * @param options - Find options
       * @returns Promise when iteration ends
       */
      async each(
        callback: (item: T) => void | false,
        options?: Types.FindOptions<T>
      ): Promise<void> {
        const transaction = tx()
        const objectStore = transaction.objectStore(storeName)
        const { target, direction, ranges } = getQueryContext(objectStore, options)
        const indexName = options?.index
        await runEachCursor(
          target,
          ranges,
          direction,
          options,
          keyPath,
          indexName,
          (value) => callback(value as T)
        )
      },
      /**
       * Iterate keys only; return false to stop.
       * @description Runs callback per key with options applied.
       * @param callback - Invoked with key; return false to stop
       * @param options - Find options
       * @returns Promise when iteration ends
       */
      async eachKey(
        callback: (key: Types.IDBValidKey) => void | false,
        options?: Types.FindOptions<T>
      ): Promise<void> {
        const transaction = tx()
        const objectStore = transaction.objectStore(storeName)
        const { target, direction, ranges } = getQueryContext(objectStore, options)
        const indexName = options?.index
        await runEachCursor(
          target,
          ranges,
          direction,
          options,
          keyPath,
          indexName,
          (_value, key) => callback(key)
        )
      },
      /**
       * Iterate unique keys of index; return false to stop.
       * @description Key cursor on index; indexName required.
       * @param indexName - Index name
       * @param callback - Invoked with key; return false to stop
       * @param options - Find options
       * @returns Promise when iteration ends
       */
      async eachUniqueKey(
        indexName: string,
        callback: (key: Types.IDBValidKey) => void | false,
        options?: Types.FindOptions<T>
      ): Promise<void> {
        if (indexName === undefined || indexName === null || indexName === '') {
          throw new TypeError('eachUniqueKey: indexName is required')
        }
        const range = options ? Range.buildKeyRange(options) : null
        const transaction = tx()
        const index = transaction.objectStore(storeName).index(indexName)
        const direction = options?.order === 'desc' ? 'prev' : 'next'
        await Request.iterateKeyCursor(
          index,
          range,
          direction,
          callback as (key: Types.IDBValidKey) => void | false
        )
      },
      /**
       * Find items matching options.
       * @description Uses cursor or getAll plus filters.
       * @param options - Find options (filters, limit, offset)
       * @returns Promise of items array
       */
      async find(options?: Types.FindOptions<T>): Promise<T[]> {
        const hasLimitOrOffset = options?.limit !== undefined || options?.offset !== undefined
        if (isSimpleFindOptions(options) && hasLimitOrOffset) {
          const transaction = tx()
          const objectStore = transaction.objectStore(storeName)
          const { target, direction, ranges } = getQueryContext(objectStore, options)
          const offset = options?.offset ?? 0
          const limit = options?.limit ?? Infinity
          const out: T[] = []
          let cursorIndex = 0
          await runRangesSequentially(target, ranges, direction, (_value, _key) => {
            if (cursorIndex < offset) {
              cursorIndex += 1
              return
            }
            if (out.length >= limit) {
              return false
            }
            out.push(_value as T)
            cursorIndex += 1
            return
          })
          return out
        }
        const transaction = tx()
        const objectStore = transaction.objectStore(storeName)
        const { target } = getQueryContext(objectStore, options)
        const indexName = options?.index
        let resultItems: T[]
        if (options?.ranges?.length) {
          const results = await Promise.all(
            options.ranges.map(
              (keyRange) => Request.toPromise(target.getAll(keyRange)) as Promise<T[]>
            )
          )
          resultItems = results.flat()
          const rangeSeenKeys = new Set<Types.IDBValidKey>()
          resultItems = resultItems.filter((recordItem) => {
            const keyValue = (recordItem as Record<string, Types.IDBValidKey>)[keyPath]
            if (keyValue === undefined) {
              return true
            }
            if (rangeSeenKeys.has(keyValue)) {
              return false
            }
            rangeSeenKeys.add(keyValue)
            return true
          })
        } else {
          const range = options ? Range.buildKeyRange(options) : null
          const idbRequest = range ? target.getAll(range) : target.getAll()
          resultItems = (await Request.toPromise(idbRequest)) as T[]
        }
        const distinctSeenKeys = new Set<Types.IDBValidKey>()
        resultItems = resultItems.filter((recordItem) =>
          applyFindFilters(
            recordItem as unknown,
            (recordItem as Record<string, Types.IDBValidKey>)[keyPath],
            options,
            keyPath,
            indexName,
            distinctSeenKeys
          )
        )
        if (options?.order === 'desc') {
          resultItems.reverse()
        }
        if (options?.offset !== undefined) {
          resultItems = resultItems.slice(options.offset)
        }
        if (options?.limit !== undefined) {
          resultItems = resultItems.slice(0, options.limit)
        }
        return resultItems
      },
      /**
       * First item matching options.
       * @description Cursor first or find with limit one.
       * @param options - Find options
       * @returns Promise of first item or undefined
       */
      async first(options?: Types.FindOptions<T>): Promise<T | undefined> {
        if (isSimpleFindOptions(options)) {
          const direction = options?.order === 'desc' ? 'prev' : 'next'
          return await getFirstCursorEntry(tx, storeName, options, direction)
        }
        const findOpts: Types.FindOptions<T> = {
          ...options,
          limit: 1,
          order: options?.order ?? 'asc'
        }
        const resultItems = await self().find(findOpts)
        return resultItems[0]
      },
      /**
       * Get one item by key.
       * @description Resolves with value or undefined when missing.
       * @param key - Primary key
       * @returns Promise of item or undefined
       */
      async get(key: Types.IDBValidKey): Promise<T | undefined> {
        if (key === undefined || key === null) {
          return undefined
        }
        const transaction = tx()
        const idbRequest = transaction.objectStore(storeName).get(key as Types.IDBStoreKeyParam)
        const result = await Request.toPromise(idbRequest)
        return result as T | undefined
      },
      /**
       * Primary keys matching options.
       * @description Range getAllKeys or find then map keyPath.
       * @param options - Find options
       * @returns Promise of keys array
       */
      async keys(options?: Types.FindOptions<T>): Promise<Types.IDBValidKey[]> {
        if (isSimpleFindOptions(options)) {
          const transaction = tx()
          const objectStore = transaction.objectStore(storeName)
          const { target, ranges } = getQueryContext(objectStore, options)
          const keyArrays = await Promise.all(
            ranges.map(
              (keyRange) =>
                Request.toPromise(target.getAllKeys(keyRange)) as Promise<Types.IDBValidKey[]>
            )
          )
          const keyList = keyArrays.flat()
          return applyKeyListOptions(keyList, options)
        }
        const items = await self().find(options)
        return items
          .map((recordItem: unknown) => (recordItem as Record<string, Types.IDBValidKey>)[keyPath])
          .filter((keyValue): keyValue is Types.IDBValidKey => keyValue !== undefined)
      },
      /**
       * Last item matching options.
       * @description Cursor prev first or find limit one desc.
       * @param options - Find options
       * @returns Promise of last item or undefined
       */
      async last(options?: Types.FindOptions<T>): Promise<T | undefined> {
        if (isSimpleFindOptions(options)) {
          return await getFirstCursorEntry(tx, storeName, options, 'prev')
        }
        const findOpts: Types.FindOptions<T> = { ...options, limit: 1, order: 'desc' }
        const resultItems = await self().find(findOpts)
        return resultItems[0]
      },
      /**
       * Update items in place; returns count updated.
       * @description Cursor with callback returning changes or false.
       * @param changeCallback - Invoked with item; return object to merge
       * @param options - Find options
       * @returns Promise of number of items updated
       */
      async modify(
        changeCallback: (item: T) => void | Partial<T> | false,
        options?: Types.FindOptions<T>
      ): Promise<number> {
        const transaction = tx('readwrite')
        const objectStore = transaction.objectStore(storeName)
        const { target, direction, ranges } = getQueryContext(objectStore, options)
        const range = ranges[0] ?? null
        const updatedCount = await Request.iterateValueCursor(
          target,
          range,
          direction,
          (value, _key, _cursor) => changeCallback(value as T)
        )
        commitIfSupported(transaction)
        return updatedCount
      },
      /**
       * Alias for keys with same options.
       * @description Returns primary keys matching options.
       * @param options - Find options
       * @returns Promise of keys array
       */
      async primaryKeys(options?: Types.FindOptions<T>): Promise<Types.IDBValidKey[]> {
        return await self().keys(options)
      },
      /**
       * Put item; returns key.
       * @description Overwrites existing item with same key.
       * @param item - Item with keyPath field
       * @returns Promise of stored key
       */
      async put(item: T): Promise<Types.IDBValidKey> {
        const transaction = tx('readwrite')
        const idbRequest = transaction.objectStore(storeName).put(item as T)
        commitIfSupported(transaction)
        return (await Request.toPromise(idbRequest)) as Types.IDBValidKey
      },
      /**
       * Put multiple items in one transaction.
       * @description No-op when items not an array.
       * @param items - Array of items to put
       * @returns Promise when done
       */
      async putMany(items: T[]): Promise<void> {
        if (!Array.isArray(items)) {
          return
        }
        const transaction = tx('readwrite')
        const objectStore = transaction.objectStore(storeName)
        for (const item of items) {
          objectStore.put(item as T)
        }
        commitIfSupported(transaction)
        await Request.toPromiseTx(transaction)
      },
      /**
       * Unique keys from index.
       * @description Deduped keys from index; falls back to keys.
       * @param indexName - Index name
       * @param options - Find options
       * @returns Promise of unique keys array
       */
      async uniqueKeys(
        indexName?: string,
        options?: Types.FindOptions<T>
      ): Promise<Types.IDBValidKey[]> {
        if (indexName === undefined) {
          return await self().keys(options)
        }
        const range = options ? Range.buildKeyRange(options) : null
        const transaction = tx()
        const index = transaction.objectStore(storeName).index(indexName)
        const idbRequest = range ? index.getAllKeys(range) : index.getAllKeys()
        let keyList = (await Request.toPromise(idbRequest)) as Types.IDBValidKey[]
        keyList = [...new Set(keyList)]
        return applyKeyListOptions(keyList, options)
      },
      /**
       * Merge changes into item at key.
       * @description Gets existing, spreads changes, puts back.
       * @param key - Primary key
       * @param changes - Partial fields to merge
       * @returns Promise when done
       */
      async update(key: Types.IDBValidKey, changes: Partial<T>): Promise<void> {
        if (key === undefined || key === null) {
          return
        }
        const existing = await self().get(key)
        if (existing === undefined) {
          return
        }
        const updated = { ...existing, ...changes }
        await self().put(updated as T)
      }
    }
  }
}
