package io.github.igoforth.almanac.server;

import java.util.List;
import java.util.Map;

import net.minecraft.item.ItemStack;

import io.github.igoforth.almanac.out.Forms;
import io.github.igoforth.almanac.out.Json;
import io.github.igoforth.almanac.out.Sink;

/**
 * {@code forestry-bees} ({@code NaturalRecord}): every bee species of Forestry's allele registry by its uid. The
 * default princess is {@code in}, products are {@code out} and specialties {@code other}, with the species'
 * own chance per work cycle at speed 1. {@code jubilance} is the class of the rule that lets specialties come out.
 */
final class Bees extends Registry {

    Bees() {
        super("forestry-bees", "forestry.api.apiculture.IAlleleBeeSpecies", "species");
    }

    @Override
    void entries(Sink sink) throws Exception {
        final Integer ticks = integer(
            Class.forName("forestry.plugins.PluginApiculture").getField("ticksPerBeeWorkCycle").get(null));
        Object registry = Class.forName("forestry.api.genetics.AlleleManager").getField("alleleRegistry").get(null);
        final Class<?> species = Class.forName("forestry.api.apiculture.IAlleleBeeSpecies");
        for (final Object allele : ((Map<?, ?>) call(registry, "getRegisteredAlleles")).values()) {
            if (!species.isInstance(allele)) continue;
            entry(sink, () -> bee(allele, ticks));
        }
    }

    private static Json.Obj bee(Object allele, Integer ticks) throws Exception {
        Json.Obj extra = Json.obj().put("name", String.valueOf(call(allele, "getName")))
            .put("nocturnal", call(allele, "isNocturnal"))
            // In work cycles, before the world's beekeeping mode.
            .put("lifespan", gene(template(allele), "LIFESPAN", "IAlleleInteger"))
            .put("speed", Integer.valueOf(chance(gene(template(allele), "SPEED", "IAlleleFloat"))));
        String jubilance = jubilance(allele);
        if (jubilance != null) extra.put("jubilance", jubilance);
        return Json.obj().put("key", String.valueOf(call(allele, "getUID"))).put("ticks", ticks)
            .put("in", princess(allele, template(allele))).put("out", products(call(allele, "getProductChances")))
            .put("other", products(call(allele, "getSpecialtyChances"))).put("extra", extra);
    }

    /** The simple class name of the species' jubilance provider, or {@code null} when it has none to ask. */
    private static String jubilance(Object species) throws Exception {
        try {
            Object provider = call(species, "getJubilanceProvider");
            return provider == null ? null : provider.getClass().getSimpleName();
        } catch (NoSuchMethodException none) {
            return null;
        }
    }

    private static Class<?> api(String name) throws Exception {
        return Class.forName("forestry.api." + name);
    }

    private static Object root(Object species) throws Exception {
        return api("genetics.IAlleleSpecies").getMethod("getRoot").invoke(species);
    }

    /** The alleles a wild bee of the species has, by chromosome. */
    private static Object[] template(Object species) throws Exception {
        Object[] template = (Object[]) api("genetics.ISpeciesRoot").getMethod("getTemplate", String.class)
            .invoke(root(species), call(species, "getUID"));
        if (template == null) throw new Forms.Unrepresentable("no genome template");
        return template;
    }

    private static Object gene(Object[] template, String chromosome, String type) throws Exception {
        Object position = api("apiculture.EnumBeeChromosome").getField(chromosome).get(null);
        return api("genetics." + type).getMethod("getValue").invoke(template[((Enum<?>) position).ordinal()]);
    }

    private static List<Object> princess(Object species, Object[] template) throws Exception {
        Class<?> speciesRoot = api("genetics.ISpeciesRoot");
        Class<?> alleles = java.lang.reflect.Array.newInstance(api("genetics.IAllele"), 0).getClass();
        Object bee = speciesRoot.getMethod("templateAsIndividual", alleles).invoke(root(species), (Object) template);
        Enum<?> type = (Enum<?>) api("apiculture.EnumBeeType").getField("PRINCESS").get(null);
        Object stack = speciesRoot.getMethod("getMemberStack", api("genetics.IIndividual"), int.class)
            .invoke(root(species), bee, Integer.valueOf(type.ordinal()));
        List<Object> slots = Json.arr();
        slots.add(Forms.kept(Forms.slot(Forms.stack((ItemStack) stack))));
        return slots;
    }

    private static List<Object> products(Object chances) {
        List<Object> slots = Json.arr();
        if (chances == null) return slots;
        for (Map.Entry<?, ?> product : ((Map<?, ?>) chances).entrySet()) {
            slots.add(Forms.chance(Forms.slot(Forms.stack((ItemStack) product.getKey())), chance(product.getValue())));
        }
        return slots;
    }
}
