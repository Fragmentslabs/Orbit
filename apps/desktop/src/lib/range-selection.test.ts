import { describe, expect, it } from "vitest"
import { orderedIds, rangeBetween } from "./range-selection"

const order = ["a", "b", "c", "d", "e"]

describe("rangeBetween", () => {
  it("returns everything between the anchor and the target, both included", () => {
    expect(rangeBetween(order, "b", "d")).toEqual(["b", "c", "d"])
  })

  it("works in both directions", () => {
    expect(rangeBetween(order, "d", "b")).toEqual(["b", "c", "d"])
  })

  it("is the row alone when anchor and target are the same", () => {
    expect(rangeBetween(order, "c", "c")).toEqual(["c"])
  })

  it("falls back to the clicked row when there is no usable anchor", () => {
    expect(rangeBetween(order, null, "c")).toEqual(["c"])
    expect(rangeBetween(order, undefined, "c")).toEqual(["c"])
    expect(rangeBetween(order, "gone", "c")).toEqual(["c"])
  })

  it("selects nothing when the target is not in the list", () => {
    expect(rangeBetween(order, "a", "zzz")).toEqual([])
  })

  it("only spans the rows that are visible (a collapsed folder is not in the order)", () => {
    expect(rangeBetween(["a", "e"], "a", "e")).toEqual(["a", "e"])
  })
})

describe("orderedIds", () => {
  it("keeps the first occurrence and drops empty values", () => {
    expect(orderedIds(["a", null, "b", "a", undefined, "", "c"])).toEqual(["a", "b", "c"])
  })
})
