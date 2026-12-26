# Room icon reference

The `icons` map under `ensemble.rooms` in rooms.yaml is optional. Keys are Home Assistant area IDs. Ensemble first checks for a valid custom glyph, then the area's assigned HA icon, then a house. There is no separate room registry to maintain.

```yaml
    icons:
      living_room: sofa
      kitchen: kitchen
      office: office
```

| Intended use | Glyphs |
| --- | --- |
| Living and work | `sofa`, `office`, `game`, `clapper` |
| Bedrooms and bathrooms | `suite`, `sink`, `bath`, `shower` |
| Food and drink | `kitchen`, `dine`, `bar` |
| Hallways and storage | `house`, `foyer`, `stairs`, `attic`, `garage` |
| Utilities and outdoors | `laundry`, `boiler`, `server`, `tree` |

See the [demo map](examples/demo/config/rooms.yaml) for a working example. The heading of a scene has its own optional `icon` entry.
