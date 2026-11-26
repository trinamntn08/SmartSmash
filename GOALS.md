# SmartSmash goals

## App brief

SmartSmash helps badminton players film practice on an everyday phone and see their fastest measured smash in km/h. The owner will pilot it with one standard Google Pixel 6 on a tripod at the side of the court. Recorded reference material will supply accuracy evidence because the owner has no radar or second camera. The product should reach web, Android, and iOS, with Android first for native capture.

## First milestone

Import one short original Pixel 6 recording of several straight practice smashes. Calibrate the vertical flight plane once, identify candidate impacts, and mark the shuttle's cork on decoded frames. Rank the usable shots by average speed from 15 to 45 ms after impact. Show **Fastest measured smash**, **Average speed 15–45 ms after impact**, the winning replay when there is a clear winner, and how many reviewed shots were measurable. Explain close results, unusable candidates, and recordings without a measurable shot.

Start with a local desktop web reviewer if the stock camera files preserve measurement timing and show enough of the cork. Run a small Android capture experiment if clear footage needs a better recording route. Verify the calculation with known motion, test the actual Pixel 6 workflow, and use suitable same-shot reference footage to assess speed accuracy and winner selection. See the [first milestone implementation plan](docs/plans/first-measurement.md).

## Later milestones

Suggest tracks and impact moments for confirmation after manual measurement is repeatable and reference accuracy is established. Release native Android capture first, then bring the validated measurement workflow to iOS. Add automatic fastest-smash selection per rally before expanding into history, personal bests, and other player features.
