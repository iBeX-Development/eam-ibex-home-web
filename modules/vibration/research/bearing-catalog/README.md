# V47 bearing reference catalogue

The shard JSON files contain reviewable engineering source data for the V91 release. Each model specifies an RPM axis, its source worksheet row ranges, and frequency columns. Columns use a constant, a previous column, a formula with explicit corrections, or a literal numeric array.

The build materializes the existing compressed catalogue format and compares the ordered JSON for each shard to the original V91 SHA-256 in the manifest. The expected reference contains 1,786 models and 1,073,386 RPM rows.
