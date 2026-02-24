import type * as Types from '@app/Types.ts'

/**
 * Wraps IDBRequest and cursor APIs in promises.
 * @description Converts IndexedDB callbacks to async/await.
 */
export default class Request {
  /**
   * Get first cursor entry (value and key).
   * @description Opens cursor and returns first result or null.
   * @param target - Object store or index
   * @param range - Key range or null
   * @param direction - Cursor direction
   * @returns Promise of first entry or null
   */
  static getFirstCursorValue(
    target: IDBObjectStore | IDBIndex,
    range: IDBKeyRange | null,
    direction: IDBCursorDirection
  ): Promise<Types.FirstCursorValue | null> {
    return new Promise((resolve, reject) => {
      const idbRequest = target.openCursor(range, direction)
      idbRequest.onsuccess = () => {
        const cursor = idbRequest.result
        if (!cursor) {
          resolve(null)
          return
        }
        resolve({ value: cursor.value, key: cursor.key as Types.IDBValidKey })
      }
      idbRequest.onerror = () => reject(idbRequest.error)
    })
  }

  /**
   * Iterate cursor keys; callback can return false to stop.
   * @description Opens key cursor and invokes callback per key.
   * @param target - Object store or index
   * @param range - Key range or null for all
   * @param direction - Cursor direction
   * @param callback - Invoked with key; return false to stop
   * @returns Promise when iteration ends
   */
  static iterateKeyCursor(
    target: IDBObjectStore | IDBIndex,
    range: IDBKeyRange | null,
    direction: IDBCursorDirection,
    callback: (key: Types.IDBValidKey) => void | false
  ): Promise<void> {
    return new Promise((resolve, reject) => {
      const idbRequest = target.openKeyCursor(range, direction)
      idbRequest.onsuccess = () => {
        const cursor = idbRequest.result
        if (!cursor) {
          resolve()
          return
        }
        const callbackResult = callback(cursor.key as Types.IDBValidKey)
        if (callbackResult === false) {
          resolve()
          return
        }
        cursor.continue()
      }
      idbRequest.onerror = () => reject(idbRequest.error)
    })
  }

  /**
   * Iterate cursor with optional in-place update.
   * @description Callback may return object to merge and update.
   * @param target - Object store or index
   * @param range - Key range or null
   * @param direction - Cursor direction
   * @param callback - (value, key, cursor); return object to update
   * @returns Promise with count of updated items
   */
  static iterateValueCursor(
    target: IDBObjectStore | IDBIndex,
    range: IDBKeyRange | null,
    direction: IDBCursorDirection,
    callback: (
      value: unknown,
      key: Types.IDBValidKey,
      cursor: IDBCursorWithValue
    ) => void | false | object
  ): Promise<number> {
    return new Promise((resolve, reject) => {
      let updatedCount = 0
      const idbRequest = target.openCursor(range, direction)
      idbRequest.onsuccess = () => {
        const cursor = idbRequest.result
        if (!cursor) {
          resolve(updatedCount)
          return
        }
        const cursorValue = cursor.value
        const cursorKey = cursor.key as Types.IDBValidKey
        const callbackResult = callback(cursorValue, cursorKey, cursor)
        if (callbackResult === false) {
          resolve(updatedCount)
          return
        }
        if (
          callbackResult !== undefined &&
          callbackResult !== null &&
          typeof callbackResult === 'object' &&
          !Array.isArray(callbackResult)
        ) {
          const valueToWrite = { ...(cursorValue as object), ...callbackResult }
          cursor.update(valueToWrite)
          updatedCount += 1
        }
        cursor.continue()
      }
      idbRequest.onerror = () => reject(idbRequest.error)
    })
  }

  /**
   * Iterate cursor values read-only; false stops.
   * @description Callback gets value and key; return false to stop.
   * @param target - Object store or index
   * @param range - Key range or null
   * @param direction - Cursor direction
   * @param callback - (value, key); return false to stop
   * @returns Promise true if finished, false if stopped
   */
  static iterateValueCursorReadOnly(
    target: IDBObjectStore | IDBIndex,
    range: IDBKeyRange | null,
    direction: IDBCursorDirection,
    callback: (value: unknown, key: Types.IDBValidKey) => void | false
  ): Promise<boolean> {
    const cursorFinished = true
    const cursorStopped = false
    return new Promise((resolve, reject) => {
      const idbRequest = target.openCursor(range, direction)
      idbRequest.onsuccess = () => {
        const cursor = idbRequest.result
        if (!cursor) {
          resolve(cursorFinished)
          return
        }
        const callbackResult = callback(cursor.value, cursor.key as Types.IDBValidKey)
        if (callbackResult === false) {
          resolve(cursorStopped)
          return
        }
        cursor.continue()
      }
      idbRequest.onerror = () => reject(idbRequest.error)
    })
  }

  /**
   * Wrap IDBRequest in Promise.
   * @description Resolves with result or rejects with error.
   * @param idbRequest - Native IDB request
   * @returns Promise of request result
   */
  static toPromise<T>(idbRequest: IDBRequest<T>): Promise<T> {
    return new Promise((resolve, reject) => {
      idbRequest.onsuccess = () => resolve(idbRequest.result)
      idbRequest.onerror = () => reject(idbRequest.error)
    })
  }

  /**
   * Wrap transaction complete/error in Promise.
   * @description Resolves when transaction completes.
   * @param transaction - IDB transaction
   * @returns Promise that resolves when done
   */
  static toPromiseTx(transaction: IDBTransaction): Promise<void> {
    return new Promise((resolve, reject) => {
      transaction.oncomplete = () => resolve()
      transaction.onerror = () => reject(transaction.error)
    })
  }
}
