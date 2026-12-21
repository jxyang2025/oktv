package com.fongmi.android.tv.ui.dialog;

import android.app.Dialog;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Bundle;
import android.text.TextUtils;
import android.view.Gravity;
import android.view.View;
import android.widget.Button;
import android.widget.CheckBox;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.fragment.app.DialogFragment;

import com.fongmi.android.tv.App;
import com.fongmi.android.tv.R;
import com.fongmi.android.tv.api.config.VodConfig;
import com.fongmi.android.tv.bean.Config;
import com.fongmi.android.tv.bean.Parse;
import com.fongmi.android.tv.bean.Site;
import com.fongmi.android.tv.bean.VirtualDepot;
import com.fongmi.android.tv.setting.SiteHealthStore;
import com.fongmi.android.tv.setting.SiteResourceType;
import com.fongmi.android.tv.setting.VirtualDepotSource;
import com.fongmi.android.tv.setting.VirtualDepotStore;
import com.fongmi.android.tv.utils.Notify;
import com.fongmi.android.tv.utils.ResUtil;
import com.fongmi.android.tv.utils.Task;
import com.google.android.material.dialog.MaterialAlertDialogBuilder;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Code-built dialog (shared by mobile/leanback) for composing virtual depots.
 * Lines may come from several different subscriptions: every source repository
 * is listed and can be enabled, the selected lines are merged into one list and
 * conflicting site keys are renamed so that both repositories stay playable.
 */
public class VirtualDepotDialog extends DialogFragment {

    private static final int COLOR_PRIMARY = 0xFF1A73E8;
    private static final int COLOR_INPUT_TEXT = 0xFF202124;
    private static final int COLOR_INPUT_HINT = 0xFF5F6368;
    private static final int COLOR_SUB = 0xFF9AA4B8;
    private static final int COLOR_PANEL = 0xFF182338;

    private final List<Config> sources = new ArrayList<>();
    private final List<Line> lines = new ArrayList<>();
    private final Map<String, String> typeOverrides = new LinkedHashMap<>();
    private final Map<String, List<Line>> sourceLines = new LinkedHashMap<>();
    private final Set<String> selectedSources = new LinkedHashSet<>();
    private final Set<String> loadedSources = new LinkedHashSet<>();
    private final Set<String> loadingSources = new LinkedHashSet<>();
    private final Map<String, Parse> parseMap = new LinkedHashMap<>();
    private final List<String> flags = new ArrayList<>();
    private final List<String> ads = new ArrayList<>();
    private int loadToken = 0;
    /** True while a stored depot is being restored; guards against render-time side effects. */
    private boolean restoring = false;

    private EditText nameInput;
    private TextView summary;
    private LinearLayout listBox;
    private LinearLayout sourceBox;
    private LinearLayout filterRow;
    private LinearLayout sortRow;
    private Runnable callback;
    private String editingId = "";
    private String filter = VirtualDepot.FILTER_ALL;
    private int sortMode = VirtualDepot.SORT_DEFAULT;

    public static VirtualDepotDialog create(Runnable callback) {
        VirtualDepotDialog dialog = new VirtualDepotDialog();
        dialog.callback = callback;
        return dialog;
    }

    @NonNull
    @Override
    public Dialog onCreateDialog(@Nullable Bundle savedInstanceState) {
        initSources();
        MaterialAlertDialogBuilder builder = new MaterialAlertDialogBuilder(requireActivity(), R.style.ThemeOverlay_WebHTV_LightDialog);
        builder.setTitle(R.string.vd_title);
        builder.setView(buildView());
        builder.setPositiveButton(R.string.vd_save, null);
        builder.setNegativeButton(R.string.dialog_negative, null);
        return builder.create();
    }

    @Override
    public void onStart() {
        super.onStart();
        Dialog dialog = getDialog();
        if (dialog == null || dialog.getWindow() == null) return;
        int w = (int) (ResUtil.getScreenWidth(requireContext()) * (ResUtil.isLand(requireContext()) ? 0.62f : 0.94f));
        dialog.getWindow().setLayout(w, (int) (ResUtil.getScreenHeight(requireContext()) * 0.86f));
        if (dialog instanceof androidx.appcompat.app.AlertDialog alert) {
            alert.getButton(Dialog.BUTTON_POSITIVE).setOnClickListener(v -> onSave());
        }
        if (selectedSources.isEmpty() && !sources.isEmpty()) selectSource(sources.get(0), true);
        renderSources();
        renderList();
    }

    /** The repository the user is currently working with, plus every other one. */
    private void initSources() {
        sources.clear();
        Config current = currentSource();
        if (current != null) sources.add(current);
        for (Config config : VirtualDepotSource.listConfigs()) {
            if (current != null && config.getId() == current.getId()) continue;
            sources.add(config);
        }
    }

    private Config currentSource() {
        Config active = VodConfig.get().getConfig();
        if (active != null && !active.isEmpty() && !VirtualDepotStore.isVirtual(active.getUrl())) return active;
        for (Config config : VirtualDepotSource.listConfigs()) return config;
        return null;
    }

    private View buildView() {
        int pad = ResUtil.dp2px(16);
        ScrollView scroll = new ScrollView(requireContext());
        LinearLayout root = new LinearLayout(requireContext());
        root.setOrientation(LinearLayout.VERTICAL);
        root.setPadding(pad, pad, pad, pad);

        nameInput = new EditText(requireContext());
        nameInput.setHint(R.string.vd_name_hint);
        nameInput.setTextColor(COLOR_INPUT_TEXT);
        nameInput.setHintTextColor(COLOR_INPUT_HINT);
        nameInput.setTextSize(15);
        nameInput.setSingleLine(true);
        GradientDrawable inputBg = new GradientDrawable();
        inputBg.setColor(0xFFF1F3F6);
        inputBg.setCornerRadius(ResUtil.dp2px(6));
        inputBg.setStroke(ResUtil.dp2px(1), 0xFFBFC7D5);
        nameInput.setBackground(inputBg);
        nameInput.setPadding(ResUtil.dp2px(10), ResUtil.dp2px(10), ResUtil.dp2px(10), ResUtil.dp2px(10));
        root.addView(nameInput, lp(-1, -2));

        summary = new TextView(requireContext());
        summary.setTextSize(13);
        summary.setTextColor(COLOR_SUB);
        summary.setPadding(0, ResUtil.dp2px(6), 0, ResUtil.dp2px(8));
        root.addView(summary, lp(-1, -2));

        sortRow = new LinearLayout(requireContext());
        sortRow.setOrientation(LinearLayout.HORIZONTAL);
        addChoice(sortRow, R.string.vd_sort_default, VirtualDepot.SORT_DEFAULT, true);
        addChoice(sortRow, R.string.vd_sort_health, VirtualDepot.SORT_HEALTH, false);
        addChoice(sortRow, R.string.vd_sort_name, VirtualDepot.SORT_NAME, false);
        root.addView(label(R.string.vd_sort_label));
        root.addView(sortRow, lp(-1, -2));

        filterRow = new LinearLayout(requireContext());
        filterRow.setOrientation(LinearLayout.HORIZONTAL);
        addFilter(filterRow, R.string.vd_filter_all, VirtualDepot.FILTER_ALL, true);
        addFilter(filterRow, R.string.vd_filter_pan, SiteResourceType.PAN.name(), false);
        addFilter(filterRow, R.string.vd_filter_magnet, SiteResourceType.MAGNET.name(), false);
        addFilter(filterRow, R.string.vd_filter_direct, SiteResourceType.DIRECT.name(), false);
        root.addView(label(R.string.vd_filter_label));
        root.addView(filterRow, lp(-1, -2));

        root.addView(label(R.string.vd_sources_label));
        sourceBox = new LinearLayout(requireContext());
        sourceBox.setOrientation(LinearLayout.VERTICAL);
        sourceBox.setBackgroundColor(COLOR_PANEL);
        sourceBox.setPadding(ResUtil.dp2px(8), ResUtil.dp2px(6), ResUtil.dp2px(8), ResUtil.dp2px(6));
        root.addView(sourceBox, lp(-1, -2));

        root.addView(label(R.string.vd_lines_label));
        listBox = new LinearLayout(requireContext());
        listBox.setOrientation(LinearLayout.VERTICAL);
        listBox.setBackgroundColor(COLOR_PANEL);
        listBox.setPadding(ResUtil.dp2px(8), ResUtil.dp2px(8), ResUtil.dp2px(8), ResUtil.dp2px(8));
        root.addView(listBox, lp(-1, -2));

        LinearLayout manage = new LinearLayout(requireContext());
        manage.setOrientation(LinearLayout.HORIZONTAL);
        manage.setGravity(Gravity.CENTER_VERTICAL);
        manage.setPadding(0, ResUtil.dp2px(12), 0, 0);
        Button loadBtn = button(R.string.vd_load_existing);
        loadBtn.setOnClickListener(v -> showDepotList(false));
        Button deleteBtn = button(R.string.vd_delete_current);
        deleteBtn.setOnClickListener(v -> showDepotList(true));
        manage.addView(loadBtn, lp(0, -2, 1));
        manage.addView(deleteBtn, lp(0, -2, 1));
        root.addView(manage, lp(-1, -2));

        scroll.addView(root, lp(-1, -2));
        return scroll;
    }

    private void addChoice(LinearLayout row, int text, int mode, boolean selected) {
        TextView tv = new TextView(requireContext());
        tv.setText(text);
        tv.setTextSize(13);
        tv.setPadding(ResUtil.dp2px(10), ResUtil.dp2px(8), ResUtil.dp2px(10), ResUtil.dp2px(8));
        tv.setTag(mode);
        tv.setTextColor(selected ? COLOR_PRIMARY : COLOR_SUB);
        tv.setTypeface(null, selected ? Typeface.BOLD : Typeface.NORMAL);
        tv.setOnClickListener(v -> {
            sortMode = (int) v.getTag();
            for (int i = 0; i < row.getChildCount(); i++) {
                TextView child = (TextView) row.getChildAt(i);
                boolean on = child == v;
                child.setTextColor(on ? COLOR_PRIMARY : COLOR_SUB);
                child.setTypeface(null, on ? Typeface.BOLD : Typeface.NORMAL);
            }
            updateSummary();
        });
        row.addView(tv, lp(0, -2, 1));
    }

    private void addFilter(LinearLayout row, int text, String value, boolean selected) {
        TextView tv = new TextView(requireContext());
        tv.setText(text);
        tv.setTextSize(13);
        tv.setPadding(ResUtil.dp2px(10), ResUtil.dp2px(8), ResUtil.dp2px(10), ResUtil.dp2px(8));
        tv.setTag(value);
        tv.setTextColor(selected ? COLOR_PRIMARY : COLOR_SUB);
        tv.setTypeface(null, selected ? Typeface.BOLD : Typeface.NORMAL);
        tv.setOnClickListener(v -> {
            filter = (String) v.getTag();
            for (int i = 0; i < row.getChildCount(); i++) {
                TextView child = (TextView) row.getChildAt(i);
                boolean on = child == v;
                child.setTextColor(on ? COLOR_PRIMARY : COLOR_SUB);
                child.setTypeface(null, on ? Typeface.BOLD : Typeface.NORMAL);
            }
            renderList();
        });
        row.addView(tv, lp(0, -2, 1));
    }

    private TextView label(int res) {
        TextView tv = new TextView(requireContext());
        tv.setText(res);
        tv.setTextSize(14);
        tv.setTextColor(COLOR_PRIMARY);
        tv.setTypeface(null, Typeface.BOLD);
        tv.setPadding(0, ResUtil.dp2px(10), 0, ResUtil.dp2px(4));
        return tv;
    }

    private Button button(int res) {
        Button b = new Button(requireContext());
        b.setText(res);
        b.setTextSize(13);
        return b;
    }

    // region sources

    private void renderSources() {
        if (sourceBox == null) return;
        sourceBox.removeAllViews();
        if (sources.isEmpty()) {
            TextView empty = new TextView(requireContext());
            empty.setText(R.string.vd_source_none);
            empty.setTextSize(13);
            empty.setTextColor(COLOR_SUB);
            sourceBox.addView(empty, lp(-1, -2));
            return;
        }
        for (int i = 0; i < sources.size(); i++) {
            Config config = sources.get(i);
            String url = config.getUrl();
            LinearLayout row = new LinearLayout(requireContext());
            row.setOrientation(LinearLayout.HORIZONTAL);
            row.setGravity(Gravity.CENTER_VERTICAL);
            row.setPadding(ResUtil.dp2px(4), ResUtil.dp2px(6), ResUtil.dp2px(4), ResUtil.dp2px(6));

            CheckBox box = new CheckBox(requireContext());
            boolean loading = loadingSources.contains(url);
            box.setSaveEnabled(false);
            box.setChecked(selectedSources.contains(url));
            box.setEnabled(!loading);
            box.setOnCheckedChangeListener((v, isChecked) -> {
                if (restoring) return;
                selectSource(config, isChecked);
            });
            row.addView(box, lp(-2, -2));

            TextView name = new TextView(requireContext());
            name.setText(config.getDesc());
            name.setTextSize(13);
            name.setTextColor(Color.WHITE);
            name.setSingleLine(true);
            name.setEllipsize(TextUtils.TruncateAt.MIDDLE);
            row.addView(name, lp(0, -2, 1));

            TextView state = new TextView(requireContext());
            state.setTextSize(12);
            state.setTextColor(COLOR_SUB);
            if (loading) {
                state.setText(R.string.vd_source_loading);
            } else if (loadedSources.contains(url)) {
                List<Line> items = sourceLines.get(url);
                state.setText(getString(R.string.vd_source_lines, items == null ? 0 : items.size()));
                state.setTextColor(COLOR_PRIMARY);
            } else {
                state.setText("R" + (i + 1));
            }
            row.addView(state, lp(-2, -2));

            sourceBox.addView(row, lp(-1, -2));
        }
    }

    private void selectSource(Config config, boolean enable) {
        String url = config.getUrl();
        if (enable) {
            selectedSources.add(url);
            if (loadedSources.contains(url) || loadingSources.contains(url)) return;
            loadSource(config);
            return;
        }
        selectedSources.remove(url);
        removeSource(url);
    }

    private void loadSource(Config config) {
        String url = config.getUrl();
        final int token = ++loadToken;
        loadingSources.add(url);
        renderSources();
        Config active = VodConfig.get().getConfig();
        if (active != null && active.getId() == config.getId() && !VirtualDepotStore.isVirtual(url)) {
            List<Site> sites = new ArrayList<>(VodConfig.get().getSites());
            loadingSources.remove(url);
            mergeSource(config, sites, VodConfig.get().getParses(), VodConfig.get().getFlags(), VodConfig.get().getAds());
            loadedSources.add(url);
            renderSources();
            renderList();
            return;
        }
        Task.submit(() -> {
            VirtualDepotSource.Content content = null;
            try {
                content = VirtualDepotSource.load(config);
            } catch (Throwable ignored) {
            }
            VirtualDepotSource.Content result = content;
            App.post(() -> {
                if (token != loadToken) return;
                loadingSources.remove(url);
                if (!isAdded()) return;
                if (!selectedSources.contains(url)) {
                    renderSources();
                    return;
                }
                if (result == null) {
                    Notify.show(getString(R.string.vd_source_failed, config.getDesc()));
                    renderSources();
                    return;
                }
                mergeSource(config, result.getSites(), result.getParses(), result.getFlags(), result.getAds());
                loadedSources.add(url);
                renderSources();
                renderList();
            });
        });
    }

    private void removeSource(String url) {
        loadedSources.remove(url);
        List<Line> removed = sourceLines.remove(url);
        if (removed == null) return;
        for (Line line : removed) {
            lines.remove(line);
            typeOverrides.remove(line.site.getKey());
        }
        renderList();
    }

    /** Merge the lines of one repository, renaming keys that would collide. */
    private void mergeSource(Config config, List<Site> sites, List<Parse> parses, List<String> flagList, List<String> adList) {
        String url = config.getUrl();
        Set<String> keep = new LinkedHashSet<>();
        List<Line> previous = sourceLines.remove(url);
        if (previous != null) {
            for (Line line : previous) {
                lines.remove(line);
                if (line.checked) keep.add(line.origin);
                typeOverrides.remove(line.site.getKey());
            }
        }
        Set<String> used = usedKeys();
        Map<String, String> apiToKey = new LinkedHashMap<>();
        for (Line line : lines) apiToKey.putIfAbsent(apiKey(line.site), line.site.getKey());
        String tag = shortTag(config);
        List<Line> added = new ArrayList<>();
        if (sites != null) {
            for (Site site : sites) {
                if (site == null || site.isEmpty() || site.isHide()) continue;
                Site copy = copy(site);
                String origin = copy.getKey();
                if (origin.isEmpty()) continue;
                String fingerprint = apiKey(copy);
                String existing = apiToKey.get(fingerprint);
                if (existing != null) {
                    // Same line url from another repository: merge into the one already kept.
                    if (keep.contains(origin)) {
                        Line kept = findLine(existing);
                        if (kept != null) kept.checked = true;
                    }
                    continue;
                }
                String key = origin;
                if (used.contains(key)) {
                    key = origin + "@" + tag;
                    int index = 2;
                    while (used.contains(key)) {
                        key = origin + "@" + tag + index;
                        index++;
                    }
                }
                used.add(key);
                apiToKey.put(fingerprint, key);
                copy.setKey(key);
                Line line = new Line(copy, origin, url, config.getDesc(), config.getId());
                if (keep.contains(origin)) line.checked = true;
                added.add(line);
            }
        }
        lines.addAll(added);
        sourceLines.put(url, added);
        if (parses != null) {
            for (Parse parse : parses) {
                if (parse == null || parse.getName().isEmpty()) continue;
                if (!parseMap.containsKey(parse.getName())) parseMap.put(parse.getName(), parse);
            }
        }
        if (flagList != null) {
            for (String flag : flagList) {
                if (flag == null || flag.isEmpty() || flags.contains(flag)) continue;
                flags.add(flag);
            }
        }
        if (adList != null) {
            for (String ad : adList) {
                if (ad == null || ad.isEmpty() || ads.contains(ad)) continue;
                ads.add(ad);
            }
        }
    }

    private String shortTag(Config config) {
        int index = sources.indexOf(config);
        return "R" + (index < 0 ? sources.size() + 1 : index + 1);
    }

    /** Fingerprint of a line: its interface url (api), falling back to jar+key. */
    private static String apiKey(Site site) {
        return VirtualDepotStore.apiKey(site);
    }

    private Set<String> usedKeys() {
        Set<String> keys = new LinkedHashSet<>();
        for (Line line : lines) keys.add(line.site.getKey());
        return keys;
    }

    private Site copy(Site site) {
        try {
            Site result = App.gson().fromJson(App.gson().toJsonTree(site), Site.class);
            return result == null ? site : result;
        } catch (Exception e) {
            return site;
        }
    }

    // endregion

    private void renderList() {
        if (listBox == null) return;
        listBox.removeAllViews();
        int visible = 0;
        for (Line line : lines) {
            Site site = line.site;
            String type = typeOverrides.get(site.getKey());
            SiteResourceType effective = SiteResourceType.effective(type, site);
            if (!VirtualDepot.FILTER_ALL.equals(filter) && !effective.name().equals(filter)) continue;
            visible++;

            LinearLayout row = new LinearLayout(requireContext());
            row.setOrientation(LinearLayout.HORIZONTAL);
            row.setGravity(Gravity.CENTER_VERTICAL);
            row.setPadding(ResUtil.dp2px(4), ResUtil.dp2px(7), ResUtil.dp2px(4), ResUtil.dp2px(7));

            CheckBox box = new CheckBox(requireContext());
            // The line snapshot is the only source of truth. Android's saved view
            // state must not overwrite it when the fragment view is recreated.
            box.setSaveEnabled(false);
            box.setChecked(line.checked);
            box.setOnCheckedChangeListener((v, isChecked) -> {
                line.checked = isChecked;
                updateSummary();
            });
            row.addView(box, lp(-2, -2));

            TextView name = new TextView(requireContext());
            name.setText(TextUtils.isEmpty(site.getName()) ? site.getKey() : site.getName());
            name.setTextSize(14);
            name.setTextColor(Color.WHITE);
            name.setSingleLine(true);
            name.setEllipsize(TextUtils.TruncateAt.END);
            row.addView(name, lp(0, -2, 1));

            if (!TextUtils.isEmpty(line.sourceName)) {
                TextView from = new TextView(requireContext());
                from.setText(line.sourceName);
                from.setTextSize(11);
                from.setTextColor(COLOR_SUB);
                from.setSingleLine(true);
                from.setEllipsize(TextUtils.TruncateAt.END);
                from.setPadding(ResUtil.dp2px(6), 0, 0, 0);
                row.addView(from, lp(0, -2, 0.6f));
            }

            TextView typeLabel = new TextView(requireContext());
            typeLabel.setText(" " + effective.label() + " ");
            typeLabel.setTextSize(12);
            typeLabel.setTextColor(Color.WHITE);
            typeLabel.setBackgroundColor(typeColor(effective));
            typeLabel.setPadding(ResUtil.dp2px(6), ResUtil.dp2px(2), ResUtil.dp2px(6), ResUtil.dp2px(2));
            typeLabel.setOnClickListener(v -> cycleType(site.getKey()));
            row.addView(typeLabel, lp(-2, -2));

            TextView health = new TextView(requireContext());
            double score = SiteHealthStore.scoreOf(line.sourceCid, line.origin);
            health.setText(scoreText(score));
            health.setTextSize(12);
            health.setTextColor(healthColor(score));
            health.setPadding(ResUtil.dp2px(8), 0, 0, 0);
            row.addView(health, lp(-2, -2));

            listBox.addView(row, lp(-1, -2));
        }
        if (visible == 0) {
            TextView empty = new TextView(requireContext());
            empty.setText(R.string.vd_empty);
            empty.setTextColor(COLOR_SUB);
            listBox.addView(empty, lp(-1, -2));
        }
        updateSummary();
    }

    private void cycleType(String key) {
        Line line = findLine(key);
        if (line == null) return;
        SiteResourceType current = SiteResourceType.effective(typeOverrides.get(key), line.site);
        SiteResourceType[] order = {SiteResourceType.AUTO, SiteResourceType.PAN, SiteResourceType.MAGNET, SiteResourceType.DIRECT};
        int pos = 0;
        for (int i = 0; i < order.length; i++) if (order[i] == current) pos = i;
        typeOverrides.put(key, order[(pos + 1) % order.length].name());
        renderList();
    }

    private Line findLine(String key) {
        for (Line line : lines) if (line.site.getKey().equals(key)) return line;
        return null;
    }

    private int checkedCount() {
        int count = 0;
        for (Line line : lines) if (line.checked) count++;
        return count;
    }

    private void updateSummary() {
        if (summary == null) return;
        int n = checkedCount();
        String filterName = getString(VirtualDepot.FILTER_ALL.equals(filter) ? R.string.vd_filter_all :
                SiteResourceType.PAN.name().equals(filter) ? R.string.vd_filter_pan :
                SiteResourceType.MAGNET.name().equals(filter) ? R.string.vd_filter_magnet : R.string.vd_filter_direct);
        summary.setText(getString(R.string.vd_summary, n, filterName));
    }

    private void onSave() {
        String name = nameInput.getText().toString().trim();
        if (checkedCount() == 0) {
            Notify.show(R.string.vd_no_selection);
            return;
        }
        VirtualDepot depot = editingId.isEmpty() ? null : VirtualDepotStore.get(editingId);
        if (depot == null) depot = VirtualDepot.create(name);
        depot.setName(TextUtils.isEmpty(name) ? depot.getName() : name);
        if (TextUtils.isEmpty(depot.getName())) depot.setName(getString(R.string.vd_default_name));
        depot.setSortMode(sortMode);
        depot.setFilter(filter);

        List<Site> picked = new ArrayList<>();
        Map<String, String> typeMap = new HashMap<>();
        Map<String, VirtualDepot.Meta> meta = new HashMap<>();
        for (Line line : lines) {
            String key = line.site.getKey();
            if (!line.checked) continue;
            picked.add(line.site);
            String override = typeOverrides.get(key);
            if (override != null && !SiteResourceType.AUTO.name().equals(override)) typeMap.put(key, override);
            meta.put(key, new VirtualDepot.Meta(line.origin, line.sourceUrl, line.sourceName, line.sourceCid));
        }
        depot.setSites(picked);
        depot.setTypes(typeMap);
        depot.setMeta(meta);
        depot.setParses(new ArrayList<>(parseMap.values()));
        depot.setFlags(new ArrayList<>(flags));
        depot.setAds(new ArrayList<>(ads));
        VirtualDepotStore.save(depot);
        editingId = depot.getId();
        Notify.show(getString(R.string.vd_saved, depot.getName()));
        if (callback != null) callback.run();
        dismiss();
    }

    private void showDepotList(final boolean forDelete) {
        List<VirtualDepot> depots = VirtualDepotStore.load();
        if (depots.isEmpty()) {
            Notify.show(R.string.vd_none);
            return;
        }
        CharSequence[] names = new CharSequence[depots.size()];
        for (int i = 0; i < depots.size(); i++) names[i] = depots.get(i).getName() + " (" + depots.get(i).getSites().size() + ")";
        new MaterialAlertDialogBuilder(requireActivity(), R.style.ThemeOverlay_WebHTV_LightDialog)
                .setTitle(forDelete ? R.string.vd_delete_current : R.string.vd_load_existing)
                .setItems(names, (d, which) -> {
                    VirtualDepot depot = depots.get(which);
                    if (forDelete) {
                        VirtualDepotStore.delete(depot.getId());
                        Notify.show(R.string.vd_deleted);
                        if (callback != null) callback.run();
                        dismiss();
                    } else {
                        loadIntoEditor(depot);
                    }
                })
                .setNegativeButton(R.string.dialog_negative, null)
                .show();
    }

    private void loadIntoEditor(VirtualDepot depot) {
        if (depot.getSites().isEmpty()) {
            Notify.show(R.string.vd_no_selection);
            return;
        }
        restoring = true;
        loadToken++;
        editingId = depot.getId();
        nameInput.setText(depot.getName());
        sortMode = depot.getSortMode();
        // Restoring is a snapshot operation: always reveal every saved line.
        // Applying the previous playback filter here can make all restored
        // checkboxes appear missing on phones.
        filter = VirtualDepot.FILTER_ALL;
        lines.clear();
        sourceLines.clear();
        loadedSources.clear();
        selectedSources.clear();
        loadingSources.clear();
        typeOverrides.clear();
        parseMap.clear();
        flags.clear();
        ads.clear();
        // Do not deduplicate a saved snapshot by api here. Different keys can
        // legitimately share an api (different jars or settings), and dedup at
        // restore time silently discards the user's saved selections.
        for (Site site : depot.getSites()) {
            if (site == null || site.getKey().isEmpty()) continue;
            VirtualDepot.Meta meta = depot.metaOf(site.getKey());
            String origin = meta == null ? site.getKey() : meta.getOrigin();
            String url = meta == null ? "" : meta.getSource();
            String name = meta == null ? "" : meta.getName();
            int cid = meta == null ? 0 : meta.getCid();
            Line line = new Line(site, origin, url, name, cid);
            line.checked = true;
            lines.add(line);
            String type = depot.typeOf(site.getKey());
            if (!SiteResourceType.AUTO.name().equals(type)) typeOverrides.put(site.getKey(), type);
            if (!url.isEmpty()) {
                selectedSources.add(url);
                loadedSources.add(url);
                List<Line> items = sourceLines.get(url);
                if (items == null) sourceLines.put(url, new ArrayList<>());
                sourceLines.get(url).add(lines.get(lines.size() - 1));
            }
        }
        for (Parse parse : depot.getParses()) {
            if (parse == null || parse.getName().isEmpty()) continue;
            if (!parseMap.containsKey(parse.getName())) parseMap.put(parse.getName(), parse);
        }
        for (String flag : depot.getFlags()) {
            if (flag == null || flag.isEmpty() || flags.contains(flag)) continue;
            flags.add(flag);
        }
        for (String ad : depot.getAds()) {
            if (ad == null || ad.isEmpty() || ads.contains(ad)) continue;
            ads.add(ad);
        }
        for (int i = 0; i < sortRow.getChildCount(); i++) {
            TextView child = (TextView) sortRow.getChildAt(i);
            boolean on = (int) child.getTag() == sortMode;
            child.setTextColor(on ? COLOR_PRIMARY : COLOR_SUB);
            child.setTypeface(null, on ? Typeface.BOLD : Typeface.NORMAL);
        }
        for (int i = 0; i < filterRow.getChildCount(); i++) {
            TextView child = (TextView) filterRow.getChildAt(i);
            boolean on = child.getTag().equals(filter);
            child.setTextColor(on ? COLOR_PRIMARY : COLOR_SUB);
            child.setTypeface(null, on ? Typeface.BOLD : Typeface.NORMAL);
        }
        renderSources();
        renderList();
        restoring = false;
    }

    private int typeColor(SiteResourceType type) {
        switch (type) {
            case PAN: return 0xFF2E7D32;
            case MAGNET: return 0xFF8E24AA;
            case DIRECT: return 0xFF00838F;
            case AUTO: return 0xFF37474F;
            default: return 0xFF616161;
        }
    }

    private String scoreText(double score) {
        if (score > 20) return "优";
        if (score >= 0) return "良";
        if (score > -20) return "差";
        return "未知";
    }

    private int healthColor(double score) {
        if (score > 20) return 0xFF0B8043;
        if (score >= 0) return 0xFFF9A825;
        if (score > -20) return 0xFFFF5252;
        return COLOR_SUB;
    }

    private static LinearLayout.LayoutParams lp(int w, int h) {
        return new LinearLayout.LayoutParams(w, h);
    }

    private static LinearLayout.LayoutParams lp(int w, int h, float weight) {
        return new LinearLayout.LayoutParams(w, h, weight);
    }

    /** One merged line together with the repository it came from. */
    private static class Line {

        private final Site site;
        private final String origin;
        private final String sourceUrl;
        private final String sourceName;
        private final int sourceCid;
        /** Check state lives on the line itself so a reload can never wipe it. */
        private boolean checked;

        Line(Site site, String origin, String sourceUrl, String sourceName, int sourceCid) {
            this.site = site;
            this.origin = origin;
            this.sourceUrl = sourceUrl == null ? "" : sourceUrl;
            this.sourceName = sourceName == null ? "" : sourceName;
            this.sourceCid = sourceCid;
        }
    }
}
