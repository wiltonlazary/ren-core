# TODO

- **A Portal in an update that waits shows before it.** Under a
  `Pending` that shows its content, content an update builds that waits
  keeps the old content until it is ready, but a Portal in it has inserted
  its nodes already (`Portal` in `src/core.js`): the page is still as it
  was while the layer is open. rui-core's overlays read their way from the
  page's part, so right to left a Drawer whose content waits stands at the
  other edge and changes sides once it is ready. Either the Portal's nodes
  wait with the update, or what it shows does not hold the page's part. A
  `Pending` inside the overlay avoids it.
