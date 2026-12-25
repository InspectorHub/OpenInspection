/**
 * Upgrading a starter template a workspace already has — but only a copy
 * nobody has touched.
 *
 * The bundled-content sweep inserts what is missing and stamps the
 * workspace current. That leaves one gap: a starter template seeded by an
 * older release keeps its old schema forever, because the name already
 * exists. When the seed itself changes in a way an untouched copy should
 * follow — here, the Information comments that used to be included by
 * default ("Roof covering appears serviceable with no visible defects")
 * no longer are, because a factual claim about a house nobody has
 * inspected yet must not start out checked — an untouched copy should
 * change too.
 *
 * "Untouched" is proven, not guessed: the stored schema must be exactly
 * the current seed schema with the previous seed's default-on
 * Information entries switched back on (the id lists below, taken from
 * the previous seed), compared canonically so key order does not
 * matter. Anything else — an edited comment, a renamed section, a
 * default the author switched on themselves, a schema an older seed
 * wrote that differs in any other way — is not provably pristine and is
 * left exactly as it is. The cost of a false negative is the status quo
 * (the copy keeps its pre-checked Information comments until the owner
 * edits them); the cost of a false positive would be silently
 * overwriting a customer's template, so the comparison errs strict.
 *
 * The one key the comparison sets aside is `ratingSystem`: a copy may
 * carry an embedded standard the current seed does not (or the reverse,
 * once the seeds embed theirs), and that difference alone says nothing
 * about whether the comments were touched. When both sides carry one
 * they must agree, and the upgrade preserves the stored one — this
 * upgrade is about comment defaults, never about replacing a rating
 * standard a workspace is using.
 */

/** Information entry ids the previous seed shipped as `default: true`,
 *  per starter template name. This list is the proof's other half: a
 *  stored copy is pristine only if switching exactly these back on in
 *  the current seed reproduces it byte for byte (canonically). */
const PREVIOUS_DEFAULT_INFORMATION_IDS: Record<string, readonly string[]> = {
    'Mold Inspection': ['ri_basement_mold_ok', 'ri_attic_mold_ok', 'ri_crawlspace_ok', 'ri_living_ok', 'ri_roof_leak_ok', 'ri_plumb_leak_ok', 'ri_grading_ok', 'ri_coil_ok', 'ri_drain_pan_ok', 'ri_ductwork_ok', 'ri_b_efflorescence_ok', 'ri_b_humidity_ok', 'ri_k_under_sink_ok', 'ri_bath_caulk_ok', 'ri_bath_vent_ok'],
    'New Construction Final Walkthrough': ['ri_siding_ok', 'ri_paint_ext_ok', 'ri_roof_visible_ok', 'ri_grading_ok', 'ri_walkways_ok', 'ri_drywall_ok', 'ri_paint_int_ok', 'ri_flooring_ok', 'ri_trim_ok', 'ri_doors_ok', 'ri_cabinets_ok', 'ri_countertops_ok', 'ri_appliances_ok', 'ri_caulk_ok', 'ri_hvac_op_ok', 'ri_water_heat_ok', 'ri_outlets_ok', 'ri_fixtures_ok', 'ri_smoke_ok', 'ri_co_ok', 'ri_handrails_ok', 'ri_punch_critical_ok', 'ri_punch_cosmetic_ok', 'ri_warranty_ok'],
    'New Construction Pre-Drywall Inspection': ['ri_lot_grading_ok', 'ri_foundation_walls_ok', 'ri_waterproofing_ok', 'ri_anchor_bolts_ok', 'ri_floor_joists_ok', 'ri_wall_framing_ok', 'ri_headers_ok', 'ri_roof_framing_ok', 'ri_sheathing_ok', 'ri_fasteners_ok', 'ri_house_wrap_ok', 'ri_window_flashing_ok', 'ri_door_flashing_ok', 'ri_roof_underlay_ok', 'ri_supply_lines_ok', 'ri_dwv_ok', 'ri_pressure_test_ok', 'ri_shut_offs_ok', 'ri_panel_location_ok', 'ri_wire_routing_ok', 'ri_box_install_ok', 'ri_grounding_ok', 'ri_duct_install_ok', 'ri_register_loc_ok', 'ri_equip_pad_ok', 'ri_air_seal_ok', 'ri_fire_caulk_ok', 'ri_blocking_ok'],
    'Pre-Listing Inspection': ['ri_landscaping_ok', 'ri_paint_ok', 'ri_walkways_ok', 'ri_entry_door_ok', 'ri_roof_age_ok', 'ri_roof_visible_ok', 'ri_gutters_ok', 'ri_hvac_age_ok', 'ri_water_heat_ok', 'ri_electrical_ok', 'ri_plumb_ok', 'ri_walls_ok', 'ri_floor_ok', 'ri_windows_ok', 'ri_lighting_ok', 'ri_kitchen_appliances_ok', 'ri_bath_fixtures_ok', 'ri_caulk_grout_ok', 'ri_quick_wins_ok', 'ri_address_ok', 'ri_disclose_ok'],
    'Radon Measurement Report': ['ri_device_type_ok', 'ri_calibration_ok', 'ri_test_start_ok', 'ri_test_end_ok', 'ri_test_duration_ok', 'ri_floor_level_ok', 'ri_distance_walls_ok', 'ri_no_drafts_ok', 'ri_no_obstruct_ok', 'ri_doors_closed_ok', 'ri_windows_closed_ok', 'ri_hvac_normal_ok', 'ri_no_fans_ok', 'ri_avg_picocuries_ok', 'ri_high_reading_ok', 'ri_low_reading_ok', 'ri_temp_humidity_ok', 'ri_action_threshold_ok', 'ri_mitigation_ok', 'ri_retest_ok'],
    'Sewer Scope Inspection': ['ri_co_loc', 'ri_cap_ok', 'ri_pm_id', 'ri_root_none', 'ri_belly_none', 'ri_brk_none', 'ri_blk_clear', 'ri_ia_none', 'ri_mon_ok'],
    'Standard Residential Inspection': ['ri_cover_type', 'ri_cover_condition', 'ri_flash_ok', 'ri_gut_ok', 'ri_chim_ok', 'ri_sid_ok', 'ri_win_ok', 'ri_dw_ok', 'ri_gr_ok', 'ri_fnd_ok', 'ri_fr_ok', 'ri_bsmt_ok', 'ri_heat_ok', 'ri_ac_ok', 'ri_duct_ok', 'ri_filt_ok', 'ri_sup_ok', 'ri_drain_ok', 'ri_wh_ok', 'ri_fix_ok', 'ri_pan_ok', 'ri_wire_ok', 'ri_out_ok', 'ri_gfci_ok', 'ri_smk_ok', 'ri_cw_ok', 'ri_fl_ok', 'ri_st_ok', 'ri_fp_ok', 'ri_app_ok', 'ri_cab_ok', 'ri_sk_ok', 'ri_to_ok', 'ri_tub_ok', 'ri_sb_ok', 'ri_ex_ok', 'ri_ins_ok', 'ri_vt_ok', 'ri_dr_ok', 'ri_fw_ok'],
};

/** Key-order-independent JSON, so a stored schema compares by content. */
function canonical(value: unknown): string {
    if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
    if (value !== null && typeof value === 'object') {
        const entries = Object.entries(value as Record<string, unknown>)
            .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
        return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(',')}}`;
    }
    return JSON.stringify(value) ?? 'undefined';
}

type SchemaRecord = Record<string, unknown>;

function asRecord(value: unknown): SchemaRecord | null {
    return value !== null && typeof value === 'object' && !Array.isArray(value)
        ? value as SchemaRecord
        : null;
}

/** The seed schema as the previous release shipped it: the listed
 *  Information entries default-on again. Deep-cloned; the seed object
 *  itself is never mutated. */
function previousSeedSchema(seedSchema: SchemaRecord, ids: ReadonlySet<string>): SchemaRecord {
    const clone = JSON.parse(JSON.stringify(seedSchema)) as SchemaRecord;
    const sections = Array.isArray(clone.sections) ? clone.sections : [];
    for (const section of sections) {
        const items = Array.isArray(asRecord(section)?.items) ? asRecord(section)!.items as unknown[] : [];
        for (const item of items) {
            const tabs = asRecord(asRecord(item)?.tabs);
            const information = Array.isArray(tabs?.information) ? tabs.information as unknown[] : [];
            for (const entry of information) {
                const record = asRecord(entry);
                if (record && typeof record.id === 'string' && ids.has(record.id)) {
                    record.default = true;
                }
            }
        }
    }
    return clone;
}

/**
 * Whether `storedSchema` is a pristine copy of the previous seed of the
 * template named `templateName`, and if so the schema it should be
 * upgraded to (the current seed, preserving a stored embedded rating
 * system). Null when the copy is current already, was edited, or cannot
 * be proven untouched — which is what makes the sweep idempotent.
 */
export function pristineDefaultUpgrade(
    templateName: string,
    storedSchema: unknown,
    seedSchema: unknown,
): SchemaRecord | null {
    const ids = PREVIOUS_DEFAULT_INFORMATION_IDS[templateName];
    if (!ids) return null;
    const stored = asRecord(storedSchema);
    const seed = asRecord(seedSchema);
    if (!stored || !seed) return null;
    // Both sides carrying an embedded standard must carry the same one;
    // a different standard is a choice the workspace made, not a copy
    // nobody touched.
    if ('ratingSystem' in stored && 'ratingSystem' in seed
        && canonical(stored.ratingSystem) !== canonical(seed.ratingSystem)) {
        return null;
    }
    const previous = previousSeedSchema(seed, new Set(ids));
    const storedComparable = { ...stored };
    const previousComparable = { ...previous };
    delete storedComparable.ratingSystem;
    delete previousComparable.ratingSystem;
    if (canonical(storedComparable) !== canonical(previousComparable)) return null;
    const upgraded: SchemaRecord = { ...seed };
    if ('ratingSystem' in stored) upgraded.ratingSystem = stored.ratingSystem;
    return upgraded;
}
