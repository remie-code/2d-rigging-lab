public static partial class Act34
{
    static partial void OpenProduct(ref Performer performer, Scenario plan)
    {
        performer = new Product(plan);
    }

    sealed class Product : Performer
    {
        readonly ProductRunner runner;
        readonly Scenario plan;
        int section;

        public Product(Scenario plan)
        {
            this.plan = plan;
            runner = new ProductRunner(Option("motionRoot"), Out + "/takes.json", model, binding, actor.transform);
        }

        public override void Tick(int frame, float[] vowels)
        {
            int take = 0;
            if (section < plan.events.Length && frame == plan.events[section].frame)
                take = plan.events[section++].take;
            runner.Tick(frame, section, take, vowels);
        }

        public override string Probe => runner.Probe;
        public override void Dispose() => runner.Dispose();
    }
}
