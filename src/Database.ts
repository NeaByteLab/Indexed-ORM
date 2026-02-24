import type * as Types from '@app/Types.ts'
import Request from '@app/Request.ts'
import Store from '@app/Store.ts'

/**
 * IndexedDB database opener and schema builder.
 * @description Opens DB, runs upgrade, returns handle with store access.
 */
export default class Database {
  /**
   * Open database by name and version.
   * @description Runs upgrade callback on first open or version bump.
   * @param name - Database name
   * @param version - Schema version; bump to run upgrade
   * @param upgrade - Callback to create stores and indexes
   * @param openOptions - Optional durability for transactions
   * @returns Promise of DB handle with store(name)
   */
  static open(
    name: string,
    version: number,
    upgrade?: (db: Types.Builder) => void,
    openOptions?: Types.OpenOptions
  ): Promise<Types.DBHandle> {
    const storeSchema = new Map<string, Types.StoreSchemaConfig>()
    const idb = (globalThis as Types.GlobalWithIndexedDB).indexedDB
    const openRequest = idb.open(name, version)
    openRequest.onupgradeneeded = () => {
      const idbDatabase = openRequest.result
      const upgradeTransaction = openRequest.transaction
      if (!upgradeTransaction || !upgrade) {
        return
      }
      /**
       * Returns Chain for store and key path.
       * @description Creates or gets object store then adds indexes.
       * @param storeName - Object store name
       * @param keyPath - Primary key path
       * @returns Chain to add indexes
       */
      const makeChain = (storeName: string, keyPath: string): Types.Chain => {
        storeSchema.set(storeName, { keyPath, indexes: [] })
        let objectStore: IDBObjectStore
        if (idbDatabase.objectStoreNames.contains(storeName)) {
          objectStore = upgradeTransaction.objectStore(storeName)
        } else {
          objectStore = idbDatabase.createObjectStore(storeName, { keyPath })
        }
        return {
          index(indexName: string): Types.Chain {
            if (!objectStore.indexNames.contains(indexName)) {
              objectStore.createIndex(indexName, indexName, { unique: false })
            }
            return makeChain(storeName, keyPath)
          }
        }
      }
      /** Builder passed to upgrade callback for defining stores and indexes. */
      const builder: Types.Builder = {
        store(storeName: string, keyPath: string): Types.Chain {
          return makeChain(storeName, keyPath)
        }
      }
      upgrade(builder)
    }
    return Request.toPromise(openRequest).then(
      (idbDatabase: IDBDatabase): Types.DBHandle => ({
        store(storeName: string): Types.StoreHandle {
          if (storeName === undefined || storeName === null) {
            throw new TypeError('store(): storeName is required')
          }
          const schema = storeSchema.get(storeName)
          const keyPath = schema?.keyPath ?? 'id'
          return Store.createStore(
            idbDatabase,
            storeName,
            keyPath,
            openOptions?.durability !== undefined && openOptions?.durability !== null
              ? { durability: openOptions.durability }
              : undefined
          )
        }
      })
    )
  }
}
