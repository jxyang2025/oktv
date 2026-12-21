package com.fongmi.android.tv.setting;

import android.text.TextUtils;

import com.fongmi.android.tv.App;
import com.fongmi.android.tv.api.config.VodConfig;
import com.fongmi.android.tv.bean.Config;
import com.fongmi.android.tv.bean.Site;
import com.fongmi.android.tv.bean.VirtualDepot;
import com.github.catvod.utils.Prefers;
import com.google.gson.reflect.TypeToken;

import java.lang.reflect.Type;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;

/**
 * Persists virtual depots and bridges them into the normal Config/VodConfig
 * pipeline. Each depot is backed by a Config whose url is virtual://<id>, so
 * switching, home selection and backup keep working with no downstream change.
 */
public class VirtualDepotStore {

    public static final String SCHEME = "virtual://";
    private static final String KEY = "virtual_depots";
    private static final Type TYPE = new TypeToken<List<VirtualDepot>>() {}.getType();

    public static boolean isVirtual(String url) {
        return !TextUtils.isEmpty(url) && url.startsWith(SCHEME);
    }

    public static String url(String id) {
        return SCHEME + id;
    }

    public static String id(String url) {
        return isVirtual(url) ? url.substring(SCHEME.length()) : "";
    }

    public static List<VirtualDepot> load() {
        try {
            List<VirtualDepot> items = App.gson().fromJson(Prefers.getString(KEY, "[]"), TYPE);
            return items == null ? new ArrayList<>() : items;
        } catch (Exception e) {
            return new ArrayList<>();
        }
    }

    private static void save(List<VirtualDepot> items) {
        Prefers.put(KEY, App.gson().toJson(items));
    }

    public static VirtualDepot get(String id) {
        if (TextUtils.isEmpty(id)) return null;
        for (VirtualDepot depot : load()) if (depot.getId().equals(id)) return depot;
        return null;
    }

    public static VirtualDepot getByUrl(String url) {
        return get(id(url));
    }

    /** Add or update a depot and sync its backing Config record. */
    public static void save(VirtualDepot depot) {
        if (depot == null || depot.getId().isEmpty()) return;
        List<VirtualDepot> items = load();
        for (int i = 0; i < items.size(); i++) {
            if (items.get(i).getId().equals(depot.getId())) {
                items.set(i, depot);
                save(items);
                syncConfig(depot);
                return;
            }
        }
        items.add(depot);
        save(items);
        syncConfig(depot);
    }

    public static void delete(String id) {
        if (TextUtils.isEmpty(id)) return;
        List<VirtualDepot> items = load();
        items.removeIf(depot -> depot.getId().equals(id));
        save(items);
        Config.delete(url(id), VodConfig.VOD);
    }

    public static List<Config> configs() {
        List<Config> result = new ArrayList<>();
        for (VirtualDepot depot : load()) {
            Config config = Config.find(url(depot.getId()), depot.getName(), VodConfig.VOD);
            result.add(config);
        }
        return result;
    }

    private static void syncConfig(VirtualDepot depot) {
        Config.find(url(depot.getId()), depot.getName(), VodConfig.VOD).save();
    }

    /** Interface-url fingerprint used to merge duplicate lines across repositories. */
    public static String apiKey(Site site) {
        if (site == null) return "";
        String api = Config.normalize(site.getApi());
        if (!api.isEmpty()) return "api:" + api;
        return "site:" + Config.normalize(site.getJar()) + "|" + site.getKey();
    }

    /** Drop lines that share the same interface url, keeping the first occurrence. */
    public static List<Site> dedup(List<Site> sites) {
        List<Site> result = new ArrayList<>();
        if (sites == null) return result;
        Set<String> seen = new LinkedHashSet<>();
        for (Site site : sites) {
            if (site == null || site.isEmpty()) continue;
            if (seen.add(apiKey(site))) result.add(site);
        }
        return result;
    }

    /** Resolve sites for VodConfig when loading a virtual:// config. */
    public static List<Site> getSites(String url) {
        VirtualDepot depot = getByUrl(url);
        if (depot == null) return new ArrayList<>();
        List<Site> sites = dedup(depot.filteredSites());
        switch (depot.getSortMode()) {
            case VirtualDepot.SORT_HEALTH:
                sortByHealth(sites, depot);
                break;
            case VirtualDepot.SORT_NAME:
                sites.sort(Comparator.comparing(Site::getName, String.CASE_INSENSITIVE_ORDER));
                break;
            default:
                break;
        }
        return sites;
    }

    /**
     * Health score of a merged line. The score earned inside the virtual depot
     * wins, but the score the line collected inside its source repository is
     * used as a fallback so cross repository sorting still works.
     */
    public static double scoreOf(VirtualDepot depot, String key) {
        double score = SiteHealthStore.scoreOf(key);
        VirtualDepot.Meta meta = depot == null ? null : depot.metaOf(key);
        if (meta != null && !meta.getOrigin().isEmpty()) {
            score = Math.max(score, SiteHealthStore.scoreOf(meta.getCid(), meta.getOrigin()));
        }
        return score;
    }

    private static void sortByHealth(List<Site> sites, VirtualDepot depot) {
        if (sites == null || sites.size() < 2) return;
        sites.sort((a, b) -> Double.compare(scoreOf(depot, b.getKey()), scoreOf(depot, a.getKey())));
    }

    /** The spider jar used by most of the merged lines. */
    public static String primaryJar(List<Site> sites) {
        if (sites == null) return "";
        Set<String> jars = jars(sites);
        for (Site site : sites) {
            if (site == null) continue;
            String jar = site.getJar();
            if (!jar.isEmpty() && jars.contains(jar)) return jar;
        }
        return "";
    }

    /** Every distinct spider jar used by the merged lines. */
    public static Set<String> jars(List<Site> sites) {
        Set<String> jars = new LinkedHashSet<>();
        if (sites == null) return jars;
        for (Site site : sites) {
            if (site == null) continue;
            String jar = site.getJar();
            if (!jar.isEmpty()) jars.add(jar);
        }
        return jars;
    }

    /** Unique site keys currently selected across all depots (for the UI checklist). */
    public static List<String> allSiteKeys() {
        List<String> keys = new ArrayList<>();
        for (VirtualDepot depot : load()) {
            for (Site site : depot.getSites()) if (!keys.contains(site.getKey())) keys.add(site.getKey());
        }
        return keys;
    }

    public static int count() {
        return load().size();
    }
}
