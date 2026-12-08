import { describe, expect, it } from "vitest"
import { prepareForSpeech } from "./index"

const en = (text: string) => prepareForSpeech(text, { language: "en" })

describe("numbers (en)", () => {
  it.each([
    ["I have 5 cats", "I have five cats"],
    ["3.5 points", "three point five points"],
    ["3.14", "three point one four"],
    ["1,250 items", "one thousand two hundred and fifty items"],
    ["1,250,000 users", "one million two hundred and fifty thousand users"],
    ["1.250 total", "one point two five zero total"],
    ["3,5", "three point five"],
    ["12,345.67", "twelve thousand three hundred and forty-five point six seven"],
    ["-5 degrees", "minus five degrees"],
    ["0.05", "zero point zero five"],
    ["1,5 million", "one point five million"],
    ["in 2026 it grew", "in twenty twenty-six it grew"],
    ["since 1999 and in 2005", "since nineteen ninety-nine and in two thousand five"],
    ["we sold 2026 units", "we sold two thousand and twenty-six units"],
    ["GPT-5 is out", "GPT five is out"],
    ["paper A4 and MP3 and H2O", "paper A4 and MP3 and H2O"],
  ])("%j", (input, expected) => expect(en(input)).toBe(expected))
})

describe("ordinals, percentages, money (en)", () => {
  it.each([
    ["the 1st, 2nd, 3rd and 4th", "the first, second, third and fourth"],
    ["the 21st and 22nd", "the twenty-first and twenty-second"],
    ["15% off", "fifteen percent off"],
    ["10-20 people", "ten to twenty people"],
    ["1920x1080", "one thousand nine hundred and twenty by one thousand and eighty"],
    ["2x faster and 1x", "two times faster and one time"],
    ["$5.50", "five dollars and fifty cents"],
    ["$1", "one dollar"],
    ["$0.99", "ninety-nine cents"],
    ["$1.01", "one dollar and one cent"],
    ["$1,250.50", "one thousand two hundred and fifty dollars and fifty cents"],
    ["$3.5 million", "three point five million dollars"],
    ["$2k", "two thousand dollars"],
    ["€10", "ten euros"],
    ["£1.50", "one pound and fifty pence"],
    ["US$ 7", "seven dollars"],
  ])("%j", (input, expected) => expect(en(input)).toBe(expected))
})

describe("dates and times (en)", () => {
  it.each([
    ["12/25/2026", "December twenty-fifth, twenty twenty-six"],
    ["07/12/2026", "July twelfth, twenty twenty-six"],
    ["25/12/2026", "December twenty-fifth, twenty twenty-six"],
    ["2026-12-07", "December seventh, twenty twenty-six"],
    ["on 7/12", "on July twelfth"],
    ["on 12/7", "on December seventh"],
    ["2:30 PM", "two thirty p m"],
    ["9:05 AM", "nine oh five a m"],
    ["9:00 am", "nine a m"],
    ["7:30 p.m.", "seven thirty p m"],
    ["14:30", "fourteen thirty"],
    ["14:00", "fourteen hundred"],
    ["9:00", "nine o'clock"],
    ["12:00", "noon"],
    ["0:00", "midnight"],
    ["00:01:30", "one minute and thirty seconds"],
    ["9h30", "nine thirty"],
    ["24/7 support", "twenty-four seven support"],
    ["1/2 cup and 3/4 and 2/3", "one half cup and three quarters and two thirds"],
  ])("%j", (input, expected) => expect(en(input)).toBe(expected))
})

describe("units, versions, symbols (en)", () => {
  it.each([
    ["1 km", "one kilometer"],
    ["2 km", "two kilometers"],
    ["3.5 MB", "three point five megabytes"],
    ["100 km/h", "one hundred kilometers per hour"],
    ["25°C", "twenty-five degrees Celsius"],
    ["1 hour is 1h", "one hour is one hour"],
    ["2h and 30 min", "two hours and thirty minutes"],
    ["60 fps", "sixty frames per second"],
    ["5 lb and 10 ft", "five pounds and ten feet"],
    ["5-10 min", "five to ten minutes"],
    ["v1.2.3", "version one point two point three"],
    ["version 2.0 shipped", "version two point zero shipped"],
    ["192.168.0.1", "one hundred and ninety-two point one hundred and sixty-eight point zero point one"],
    ["(555) 123-4567", "five five five, one two three, four five six seven"],
    ["Tom & Jerry", "Tom and Jerry"],
    ["1 + 1 = 2", "one plus one equals two"],
    ["a ≤ b", "a less than or equal to b"],
    ["A → B", "A arrow B"],
    ["Node 18+", "Node eighteen or more"],
    ["issue #42", "issue number forty-two"],
    ["and/or", "and or"],
    ["on/off", "on or off"],
    ["Dr. Smith vs. Jones", "Doctor Smith versus Jones"],
    ["fruits, etc. Then", "fruits, et cetera. Then"],
    ["e.g. this and i.e. that", "for example this and that is that"],
    ["No. 5", "number five"],
  ])("%j", (input, expected) => expect(en(input)).toBe(expected))
})
