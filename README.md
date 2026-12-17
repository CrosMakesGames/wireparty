# WireParty

Party games on wirestring. One page: host or join, then play. Adding a game is
one file.

## Run it

1. Deploy `worker.js` as a Cloudflare Worker with a D1 database bound as
   `WIRESTRING_DB`.
2. Open `index.html`, click the gear, paste the worker address, Save.

That is the whole setup. The framework comes from jsDelivr, so there is nothing
to copy next to this folder and no build step. If you fork wirestring, change
the one URL at the bottom of `index.html`; pin a tag instead of `@main` so a
push cannot change what the page loads.

## Hosting and joining

The left half hosts: name, game, host. The worker hands back a four letter code
that no other table on that server is using. The right half joins: name and
that code. Nothing redirects; the page rebuilds itself.

A table is one shared variable, `wp:CODE`, plus a chat room of the same name,
so a reload keeps the board and the chat.

## Adding a game

Drop a file in `games/` and add its script tag to `index.html`. A game is:

    window.WirePartyGames.yourgame = {
      id: 'yourgame',
      name: 'Your Game',
      blurb: 'One line for the host screen.',
      seats: 2,
      newGame: function (host, guest) {
        return { /* fields merged into the table state */ };
      },
      mount: function (root, api) {
        // api.me(), api.opponent(), api.getState(), api.setState(next),
        // api.toast(text), api.onExit()
        return { update: function (state) {}, destroy: function () {} };
      }
    };

Write the whole table state with `api.setState(next)` after a move. The other
player receives it through `update`, so a game never touches the network
itself.

## Files

- `app.js` the shell: settings, host, join, lobby, chat, state sync
- `games/pool.js` 8-ball and 9-ball: physics, rules, rendering, input
- `games/hexchess.js` Gliński's 91 cell hexagonal chess
- `games/minichess.js` 5x5 chess: 5 pieces and 5 pawns a side, one empty rank
- `games/draftchess.js` draft chess: build your back rank from 30 points
- `games/telephone.js` the drawing telephone, up to 16 players
- `games/pieces.js` the chess piece set, shared by all three chess boards
- `styles.css` the interface

## Credits

The chess pieces are the Cburnett set from Wikimedia Commons
(https://commons.wikimedia.org/wiki/Category:SVG_chess_pieces), used unmodified
and licensed CC BY-SA 3.0.
