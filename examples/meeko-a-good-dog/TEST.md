# Test: Meeko: a good dog

**Requires OCreatures** (the `canine` type and the scene `OCrCanineIdleFC`). Without it only
`meeko-fetch` and `dog-alone` play.

Automated: `node tools/test-examples.js` (section "Meeko").

## In game

1. New game or an existing save: the journal has "A Good Dog", marker on Meeko (Riverwood road, the shack).
2. Magic > Powers has **Pet** and **Pet a dog**.
3. A woman: cast Pet at Meeko. The overlay shows "Which story do you want to play?" with A belly rub and A game of
   fetch. Arrow keys and Enter, or the mouse; Esc closes it and nothing plays. Pick each in turn on two saves.
4. A man: cast Pet at Meeko: fetch plays at once (no menu).
5. After the story: stage 20, the quest completes; `OSVCall flag meeko.pets` is 1.
6. Before step 5 (the quest takes both powers away when it completes), cast Pet a dog at another dog (a Whiterun dog, a husky): a woman and a male dog get `dog-meet`, any other pair
   (a man, a female dog) `dog-alone`. `meeko.dogs` goes up by one.
7. Cast Pet a dog at Meeko, at a wolf, at a person, at a dog that follows you: "... doesn't react." and nothing plays.
