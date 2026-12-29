// Hand-checked ranges. No diary text here. Line and sentence numbers are
// one-based and inclusive. Only an exact (path, blob) pair can use a note.
export const annotations = [
  {
    path: 'elden-ring/2026/10/2026-10-28.md', blob: 'ffdc500f2cca4f43c8280393b8f48662d4ba2b99',
    ranges: [
      { line: 31, through: 33, group: '01', kind: 'event', focus: [33, 3] },
    ],
  },
  {
    path: 'elden-ring/2026/11/2026-11-11.md', blob: 'd01c029e473f503963e788381e83623806ab7d74',
    ranges: [
      { line: 33, last: 2, group: '02', kind: 'event' },
      { line: 67, last: 2, group: '03', kind: 'event' },
    ],
  },
  {
    path: 'cohost-dev/2026/11/2026-11-11.md', blob: '488278017654e5c272fa6aa8387bb6120305a025',
    ranges: [
      { line: 21, first: 4, last: 4, group: '02', kind: 'event' },
      { line: 35, last: 3, group: '03', kind: 'event' },
    ],
  },
  {
    path: 'cohost-dev/2026/11/2026-11-14.md', blob: '30ff17cc7d139a2ffd1be6e386db9fd482186290',
    ranges: [{ line: 11, last: 2, group: '02', kind: 'retelling' }],
  },
  {
    path: 'cohost-dev/2026/11/2026-11-01-2.md', blob: '7039bbdbea2c0e962ab0cccc2ba14f96eb0aafa8',
    ranges: [{ line: 16, first: 2, last: 2, group: '04', kind: 'imagined' }],
  },
  {
    path: 'cohost-dev/2026/11/2026-11-03-5.md', blob: '7273ee85c941ebb559ee7a7e92cb7acf8a4e053e',
    ranges: [{ line: 101, group: '05', kind: 'imagined' }],
  },
  {
    path: 'elden-ring/2026/12/2026-12-12-3.md', blob: '046a04cfbff573300b618a8748f0a51ba0ba45bc',
    ranges: [{ line: 67, first: 4, last: 4, group: '06', kind: 'event' }],
  },
  {
    path: 'cohost-dev/2026/12/2026-12-12-3.md', blob: 'e788eefede983912e3455911b71d69ca4b85ac5b',
    ranges: [{ line: 35, group: '06', kind: 'event' }],
  },
]
