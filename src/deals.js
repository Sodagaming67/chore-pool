// Exclusive deals that chore askers (parents) can pick from the Deals tab.
// Edit this list to change the offers.
//
//   cost:        chore points the deal uses (a normal request costs 1)
//   regular:     a "was" price, shown crossed out only when it's higher than cost
//   effort:      stars the kid earns for finishing it (1, 2, 3 or 5)
//   oncePerWeek: true = each parent can only use this deal once per week
export const DEALS = [
  {
    id: 'room-reset',
    tag: 'Bundle',
    title: 'Room reset',
    description: 'One room of your choice, back to tidy.',
    tasks: ['Pick up and put away clutter', 'Dust the shelves', 'Take laundry to the hamper'],
    cost: 3,
    regular: 3,
    effort: 3,
  },
  {
    id: 'breakfast',
    tag: 'Exclusive',
    title: 'Breakfast in bed',
    description: 'A simple breakfast, delivered with a smile.',
    tasks: ['Make toast, cereal or something simple', 'Bring it to you and clean up after'],
    cost: 3,
    regular: 3,
    effort: 2,
  },
];
