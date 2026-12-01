# Checking player maps

When a player publishes a map, this job drives their run again in the real game and lets the map in, or turns it down with a reason.
It looks at: the name, the map's data and size, that the map is the one that was driven (its hash), the start, the finish and every checkpoint,
the time, the path of the whole run, and that the picture shows the map from where it was taken.
