import type * as Types from '@app/Types.ts'

/** IDBKeyRange constructor from global (browser). */
const keyRange = (globalThis as Types.GlobalWithIDBKeyRange).IDBKeyRange

/**
 * Builds IDBKeyRange from query options.
 * @description Converts eq, min, max, prefix into IDBKeyRange.
 */
export default class Range {
  /**
   * Build key range from options.
   * @description Returns null for invalid or empty opts.
   * @param opts - Key range options (eq, min, max, prefix)
   * @returns IDBKeyRange or null
   */
  static buildKeyRange(opts: Types.KeyRangeOptions): IDBKeyRange | null {
    if (opts === null || opts === undefined || typeof opts !== 'object') {
      return null
    }
    if (opts.eq !== undefined) {
      return keyRange.only(opts.eq)
    }
    if (opts.prefix !== undefined) {
      const prefixEnd = opts.prefix + '\uffff'
      const includeLower = false
      const includeUpper = false
      return keyRange.bound(opts.prefix, prefixEnd, includeLower, includeUpper)
    }
    if (opts.min !== undefined && opts.max !== undefined) {
      return keyRange.bound(
        opts.min,
        opts.max,
        opts.includeMin !== false,
        opts.includeMax !== false
      )
    }
    if (opts.min !== undefined) {
      return keyRange.lowerBound(opts.min, opts.includeMin !== false)
    }
    if (opts.max !== undefined) {
      return keyRange.upperBound(opts.max, opts.includeMax !== false)
    }
    return null
  }
}
