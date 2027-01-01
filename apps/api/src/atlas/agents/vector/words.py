"""Everyday words, and nothing that could be a fact.

This is a short list on purpose. A word that is missing costs the owner one extra
confirmation. A word that should not be here could hide an invented fact. So it
has no numbers, dates, degrees, units of time or ranks, and no word that is also
a well-known product or company ("triton", "snorkel", "scale", "target").
"""


def _set(text: str) -> frozenset[str]:
    return frozenset(text.split())


ORDINARY = _set(
    """
    a about above across after again against all almost along already also although always am among an and another any
    are around as at be became because become been before behind being below best better between beyond both but by
    can clear clearly close closely common complete completely correct could current currently daily dear deep deeper
    deeply did different difficult direct directly do does doing done down during each early earlier easier easily easy
    either else end enough entire especially even ever every everyone everything existing extra fast faster few fewer
    final finally first-hand for former found free frequent frequently from full fully further general get gets
    getting give given gives giving glad good great greater had hands hard has have having he hello help helped helpful
    helping helps her here hi high higher highly him his hope how however i if important in independent independently
    inside instead into is it its itself just keep keeping kept key kind know known large larger largest last late
    later least less let like likely little long longer look looking low lower main mainly many me mean means might
    more most mostly much must my myself near nearly need needed needs never new newer no nor not nothing now of off
    often old older on ongoing only onto open or other others our out outside over overall own part particular
    particularly parts past people perhaps plus possible practical present previous previously quick quickly quite rather
    real really recent recently regular regularly relevant reliable reliably right robust same see seen separate
    several shall she short should similar simple simpler simply since sincerely slow slower small smaller so some
    someone something sometimes soon still strong stronger such sure take taken takes taking than thank thanks that the
    their them themselves then there these they thing things this those though through throughout to today together
    too top toward towards true under until up upon us use used useful user users uses using usual usually various very
    via want wanted was way ways we well were what when where whether which while who whole whose why wide widely will
    with within without would yes yet you your yourself
    don doesn didn isn aren wasn weren hasn haven hadn couldn wouldn shouldn

    able achieve achieved achieving act acted add added adding address addressed adopt adopted adopting advise advised
    agree agreed aim aimed align aligned allow allowed allowing analyse analysed analysing analyze analyzed analyzing
    answer answered answering answers applied apply applying approach approached arrange arranged ask asked assess
    assessed assessing assist assisted attend attended automate automated automating avoid avoided avoiding benchmarked
    bring bringing brought build building built care cared carried carry catch caught caused change changed changes
    changing check checked checking checks choose chose chosen clean cleaned cleaning coach coached collaborate
    collaborated collaborating collect collected collecting combine combined combining communicate communicated
    compare compared comparing completed completing conduct conducted conducting connect connected connecting consider
    considered contribute contributed contributing convert converted coordinate coordinated coordinating cover covered
    covering create created creating cut cutting deal debug debugged debugging decide decided define defined defining
    deliver delivered delivering demonstrate demonstrated deploy deployed deploying describe described design designed
    designing detect detected detecting determine determined develop developed developing diagnose diagnosed discover
    discovered discuss discussed document documented documenting drive driven driving drove edit edited enable enabled
    enabling encourage encouraged engineered engineering enhance enhanced ensure ensured ensuring establish established
    evaluate evaluated evaluating examine examined execute executed expand expanded experienced explain explained
    explaining explore explored exploring extend extended extending facilitate facilitated find finding fix fixed
    fixing focus focused focusing follow followed following gather gathered generate generated generating grow growing
    guide guided handle handled handling identify identified identifying implement implemented implementing improve
    improved improving include included includes including increase increased increasing inform informed inspect
    inspected integrate integrated integrating introduce introduced investigate investigated investigating involve
    involved launch launched launching lead leading learn learned learning led limit limited made maintain maintained
    maintaining manage managed managing measure measured measuring mentor mentored mentoring migrate migrated migrating
    modelled monitor monitored monitoring move moved moving offer offered operate operated operating optimise optimised
    optimising optimize optimized optimizing organise organised organize organized own owned owning participate
    participated perform performed performing plan planned planning practise practised prepare prepared preparing
    present presented presenting prevent prevented produce produced producing profiled profiling propose proposed
    prototyped prototyping prove proved provide provided providing publish published publishing put ran read reading
    record recorded reduce reduced reducing refactor refactored refactoring refine refined relate related release
    released releasing remove removed removing replace replaced replacing report reported reporting reproduce
    reproduced request requested require required requires research researched researching resolve resolved resolving
    review reviewed reviewing rewrite rewritten rewrote run running save saved saving select selected selecting send
    sent serve served serving set share shared sharing ship shipped shipping show showed showing shown simplified
    simplify solve solved solving speak spoke start started starting stop stopped streamline streamlined strengthen
    strengthened structured studied study studying succeed suggest suggested summarise summarised summarize summarized
    support supported supporting talk taught teach teaching test tested testing think took track tracked tracking train
    trained training translate translated tried troubleshoot troubleshooting try trying tuned tuning turn turned
    understand understanding understood update updated updating validate validated validating verified verify verifying
    visualise visualised visualize visualized work worked working works write writing written wrote

    ability accuracy accurate action actions activities activity alert alerts analyses analysis answerable
    application applications architecture area areas aspect aspects attention audience audit audits automation awareness
    background baseline baselines batch batches behavior behaviour benchmark benchmarks bug bugs business candidate
    capacity case cases challenge challenges class classes classification classifier client clients code collaboration
    collection comparison comparisons component components computation computing configuration consistency consistent
    content context contribution contributions control controls conversation correctness cost costs coverage critical
    customer customers cycle data dataset datasets debugging decision decisions dependencies deployment deployments
    detail detailed details development diagnosis discussion documentation documents effective effectively effort efforts
    efficiency efficient efficiently environment environments error errors evaluation evaluations evidence example
    examples experience experiences experiment experimental experiments failure failures feature features feedback field
    file files findings focus format function functions goal goals group groups hiring idea ideas implementation
    improvement improvements individual inference information infrastructure input inputs insight insights integration
    interest interested interests interface interfaces internal investigation issue issues job jobs knowledge label
    labels language languages latency layer layers learner lesson level levels library list logic logs loop loops loss
    maintenance management manner material materials memory method methodology methods metric metrics mistake mistakes
    model modeling modelling models module modules monitoring multiple network networks notes operation operations
    opportunity output outputs paper papers pattern patterns peer peers performance period pipeline pipelines place
    platform platforms point points policy position practice practices prediction predictions preparation presentation
    priorities problem problems procedure procedures process processes processing product production products profile
    program programming programs progress project projects prompt prompts proposal prototype prototypes purpose quality
    question questions reader reason reasoning reasons regards regression regressions reliability replay repository
    representation requirement requirements responsibilities responsibility responsible result results retrieval review
    reviews risk risks role roles rule rules safe safety sample samples sampling script scripts search section
    sensitive service services setting settings setup side skill skills slice slices software solution solutions source
    sources speed stability stable stage stages standard standards step steps strategy structure subject success
    successful successfully summaries summary system systems task tasks team teams technical technique techniques
    technology text thorough throughput time timely tool tooling tools topic topics tradeoff tradeoffs training trust
    type types usability usage value variety version versions view views visibility visible website workflow workflows
    workload workloads world
    """
) - _set("first-hand")

# Only for reading requirements, where a length of experience is judged elsewhere.
REQUIREMENT_WORDS = ORDINARY | _set(
    """
    year years yr yrs month months plus minimum least exposure expertise expert advanced intermediate basic basics
    fundamentals familiarity familiar proficiency proficient fluency fluent solid proven professional commercial
    industry hands hands-on equivalent comparable preferred preferably ideally mandatory nice bonus desirable
    desired optional advantage advantageous beneficial welcome big
    demonstrable demonstrated excellent excel comfortable competent competence comprehensive extensive senior junior
    framework frameworks ecosystem stack codebase codebases internals coding programmer developer developers engineer
    engineers scientist candidates etc eg ie
    """
)
