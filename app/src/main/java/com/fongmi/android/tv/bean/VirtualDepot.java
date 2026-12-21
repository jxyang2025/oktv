package com.fongmi.android.tv.bean;

import android.text.TextUtils;

import com.fongmi.android.tv.App;
import com.fongmi.android.tv.setting.SiteResourceType;
import com.google.gson.annotations.SerializedName;

import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * A user-composed virtual repository. It stores snapshots of selected sites and
 * replay rules; VodConfig turns it into a normal site list via a virtual:// url.
 */
public class VirtualDepot {

    public static final int SORT_DEFAULT = 0;
    public static final int SORT_HEALTH = 1;
    public static final int SORT_NAME = 2;
    public static final String FILTER_ALL = "all";

    @SerializedName("id")
    private String id;
    @SerializedName("name")
    private String name;
    @SerializedName("sortMode")
    private int sortMode;
    @SerializedName("filter")
    private String filter;
    @SerializedName("sites")
    private List<Site> sites;
    @SerializedName("types")
    private Map<String, String> types;
    @SerializedName("meta")
    private Map<String, Meta> meta;
    @SerializedName("parses")
    private List<Parse> parses;
    @SerializedName("flags")
    private List<String> flags;
    @SerializedName("ads")
    private List<String> ads;

    public static VirtualDepot create(String name) {
        VirtualDepot depot = new VirtualDepot();
        depot.setId("vd_" + System.currentTimeMillis() + "_" + Long.toHexString(System.nanoTime()));
        depot.setName(TextUtils.isEmpty(name) ? "" : name.trim());
        depot.setSortMode(SORT_DEFAULT);
        depot.setFilter(FILTER_ALL);
        depot.setSites(new ArrayList<>());
        depot.setTypes(new HashMap<>());
        depot.setMeta(new HashMap<>());
        depot.setParses(new ArrayList<>());
        depot.setFlags(new ArrayList<>());
        depot.setAds(new ArrayList<>());
        return depot;
    }

    public String getId() {
        return TextUtils.isEmpty(id) ? "" : id;
    }

    public void setId(String id) {
        this.id = id;
    }

    public String getName() {
        return TextUtils.isEmpty(name) ? "" : name;
    }

    public void setName(String name) {
        this.name = name;
    }

    public int getSortMode() {
        return sortMode;
    }

    public void setSortMode(int sortMode) {
        this.sortMode = sortMode;
    }

    public String getFilter() {
        return TextUtils.isEmpty(filter) ? FILTER_ALL : filter;
    }

    public void setFilter(String filter) {
        this.filter = filter;
    }

    public List<Site> getSites() {
        return sites == null ? Collections.emptyList() : sites;
    }

    public void setSites(List<Site> sites) {
        this.sites = sites == null ? new ArrayList<>() : new ArrayList<>(sites);
    }

    public Map<String, String> getTypes() {
        return types == null ? Collections.emptyMap() : types;
    }

    public void setTypes(Map<String, String> types) {
        this.types = types == null ? new HashMap<>() : new HashMap<>(types);
    }

    public String typeOf(String key) {
        String value = getTypes().get(key);
        return TextUtils.isEmpty(value) ? SiteResourceType.AUTO.name() : value;
    }

    public Map<String, Meta> getMeta() {
        return meta == null ? Collections.emptyMap() : meta;
    }

    public void setMeta(Map<String, Meta> meta) {
        this.meta = meta == null ? new HashMap<>() : new HashMap<>(meta);
    }

    public Meta metaOf(String key) {
        return getMeta().get(key);
    }

    public void putMeta(String key, Meta item) {
        if (TextUtils.isEmpty(key) || item == null) return;
        if (meta == null) meta = new HashMap<>();
        meta.put(key, item);
    }

    public List<Parse> getParses() {
        return parses == null ? Collections.emptyList() : parses;
    }

    public void setParses(List<Parse> parses) {
        this.parses = parses == null ? new ArrayList<>() : new ArrayList<>(parses);
    }

    public List<String> getFlags() {
        return flags == null ? Collections.emptyList() : flags;
    }

    public void setFlags(List<String> flags) {
        this.flags = flags == null ? new ArrayList<>() : new ArrayList<>(flags);
    }

    public List<String> getAds() {
        return ads == null ? Collections.emptyList() : ads;
    }

    public void setAds(List<String> ads) {
        this.ads = ads == null ? new ArrayList<>() : new ArrayList<>(ads);
    }

    public boolean isEmpty() {
        return getSites().isEmpty();
    }

    /** Sites after applying the resource-type filter (sorting is applied later). */
    public List<Site> filteredSites() {
        String f = getFilter();
        List<Site> result = new ArrayList<>();
        for (Site site : getSites()) {
            if (site == null || site.isEmpty()) continue;
            if (FILTER_ALL.equals(f)) {
                result.add(site);
                continue;
            }
            try {
                SiteResourceType expected = SiteResourceType.valueOf(f);
                if (SiteResourceType.effective(typeOf(site.getKey()), site) == expected) result.add(site);
            } catch (Exception e) {
                if (f.equalsIgnoreCase(typeOf(site.getKey()))) result.add(site);
            }
        }
        return result;
    }

    public String toJson() {
        return App.gson().toJson(this);
    }

    /**
     * Where a merged line comes from. The original key is kept so that health
     * scores collected inside the source repository stay usable, and the source
     * config id allows the app to look the score up in the right bucket.
     */
    public static class Meta {

        @SerializedName("origin")
        private String origin;
        @SerializedName("source")
        private String source;
        @SerializedName("name")
        private String name;
        @SerializedName("cid")
        private Integer cid;

        public Meta() {
        }

        public Meta(String origin, String source, String name, Integer cid) {
            this.origin = origin;
            this.source = source;
            this.name = name;
            this.cid = cid;
        }

        public String getOrigin() {
            return TextUtils.isEmpty(origin) ? "" : origin;
        }

        public void setOrigin(String origin) {
            this.origin = origin;
        }

        public String getSource() {
            return TextUtils.isEmpty(source) ? "" : source;
        }

        public void setSource(String source) {
            this.source = source;
        }

        public String getName() {
            return TextUtils.isEmpty(name) ? "" : name;
        }

        public void setName(String name) {
            this.name = name;
        }

        public int getCid() {
            return cid == null ? 0 : cid;
        }

        public void setCid(Integer cid) {
            this.cid = cid;
        }
    }

    public static VirtualDepot objectFrom(String json) {
        try {
            VirtualDepot depot = App.gson().fromJson(json, VirtualDepot.class);
            return depot == null ? new VirtualDepot() : depot;
        } catch (Exception e) {
            return new VirtualDepot();
        }
    }
}
