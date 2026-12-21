package com.fongmi.android.tv.setting;

import android.text.TextUtils;

import com.fongmi.android.tv.api.Decoder;
import com.fongmi.android.tv.api.config.VodConfig;
import com.fongmi.android.tv.bean.Config;
import com.fongmi.android.tv.bean.Depot;
import com.fongmi.android.tv.bean.Parse;
import com.fongmi.android.tv.bean.Site;
import com.fongmi.android.tv.utils.UrlUtil;
import com.github.catvod.utils.Json;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;

import java.util.ArrayList;
import java.util.List;

/**
 * Reads the raw content of any VOD subscription so that a virtual depot can
 * merge lines coming from several different repositories. Each source keeps its
 * own spider jar, otherwise csp_ lines coming from another repository would
 * not be able to load their spider.
 */
public class VirtualDepotSource {

    private static final String TAG = "virtual-depot";

    /** Every VOD subscription except the virtual ones. */
    public static List<Config> listConfigs() {
        List<Config> result = new ArrayList<>();
        for (Config config : Config.getAll(VodConfig.VOD)) {
            if (config == null || config.isEmpty()) continue;
            if (VirtualDepotStore.isVirtual(config.getUrl())) continue;
            result.add(config);
        }
        return result;
    }

    /** Download one subscription and parse its sites / parses / flags. */
    public static Content load(Config config) throws Exception {
        if (config == null || config.isEmpty()) throw new IllegalArgumentException("empty config");
        JsonObject object = fetch(config.getUrl());
        if (object.has("urls")) {
            List<Depot> items = Depot.arrayFrom(object.getAsJsonArray("urls").toString());
            if (!items.isEmpty()) {
                Config target = Config.find(items.get(0), VodConfig.VOD);
                if (!TextUtils.equals(target.getUrl(), config.getUrl())) object = fetch(target.getUrl());
            }
        }
        CustomCspSetting.inject(object);
        String spider = Json.safeString(object, "spider");
        List<Site> sites = new ArrayList<>();
        for (JsonElement element : Json.safeListElement(object, "sites")) {
            Site site = Site.objectFrom(element, spider);
            if (site.isEmpty() || site.getKey().isEmpty()) continue;
            sites.add(site);
        }
        List<Parse> parses = new ArrayList<>();
        for (JsonElement element : Json.safeListElement(object, "parses")) {
            Parse parse = Parse.objectFrom(element);
            if (parse == null || parse.getName().isEmpty()) continue;
            parses.add(parse);
        }
        return new Content(sites, parses, Json.safeListString(object, "flags"), Json.safeListString(object, "ads"));
    }

    private static JsonObject fetch(String url) throws Exception {
        String json = Decoder.getJson(UrlUtil.convert(url), TAG);
        return Json.parse(json).getAsJsonObject();
    }

    public static class Content {

        private final List<Site> sites;
        private final List<Parse> parses;
        private final List<String> flags;
        private final List<String> ads;

        public Content(List<Site> sites, List<Parse> parses, List<String> flags, List<String> ads) {
            this.sites = sites == null ? new ArrayList<>() : sites;
            this.parses = parses == null ? new ArrayList<>() : parses;
            this.flags = flags == null ? new ArrayList<>() : flags;
            this.ads = ads == null ? new ArrayList<>() : ads;
        }

        public List<Site> getSites() {
            return sites;
        }

        public List<Parse> getParses() {
            return parses;
        }

        public List<String> getFlags() {
            return flags;
        }

        public List<String> getAds() {
            return ads;
        }
    }
}
